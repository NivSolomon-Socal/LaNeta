import { Redis } from "ioredis";

export type RedisClient = Redis;

/**
 * Creates a Redis connection that fails fast: while Redis is unreachable,
 * commands error right away (at most 1 s) instead of queueing, so callers can
 * fall back (cache → load from the source, rate limit → let the request through).
 * It keeps reconnecting in the background with a capped backoff
 * (laneta-server gave up for good after 5 attempts).
 *
 * `blocking: true` gives the opposite, for long-lived background connections
 * (BullMQ workers, the Socket.io adapter's pub/sub): commands wait out an
 * outage in the offline queue and are never cut short, because BullMQ's
 * blocking reads legitimately wait for minutes. BullMQ requires
 * `maxRetriesPerRequest: null` on a Worker's connection.
 *
 * `rediss://` URLs use TLS.
 */
export function createRedisClient(url: string, options: { name?: string; blocking?: boolean } = {}): RedisClient {
  const name = options.name ?? "redis";
  const client = options.blocking
    ? new Redis(url, {
        connectionName: name,
        connectTimeout: 2_000,
        enableOfflineQueue: true,
        maxRetriesPerRequest: null,
        retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
      })
    : new Redis(url, {
        connectionName: name,
        connectTimeout: 2_000,
        // No command waits more than 1 s, even if Redis hangs instead of refusing.
        commandTimeout: 1_000,
        // Commands sent while the first connection is still opening wait for it
        // (so the first requests after a deploy are cached and counted)...
        enableOfflineQueue: true,
        maxRetriesPerRequest: 1,
        retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
      });
  if (!options.blocking) {
    // ...but once it has connected or failed, commands fail immediately while
    // Redis is unreachable instead of queueing.
    const failFast = () => {
      client.options.enableOfflineQueue = false;
    };
    client.once("ready", failFast);
    client.once("error", failFast);
  }

  // Log each kind of connection error once until the connection recovers,
  // instead of every 5 seconds while Redis is down.
  let lastError: string | undefined;
  client.on("error", (error: Error & { code?: string }) => {
    // A refused connection arrives with an empty message; the code says what happened.
    const message = error.message || error.code || error.name;
    if (message === lastError) return;
    lastError = message;
    console.warn(`[${name}] connection error: ${message}`);
  });
  client.on("ready", () => {
    if (lastError) console.info(`[${name}] reconnected`);
    lastError = undefined;
  });
  return client;
}

/** True when the client is connected and accepting commands. */
export function isRedisReady(client: RedisClient | null | undefined): boolean {
  return client?.status === "ready";
}

let shared: RedisClient | null | undefined;

/**
 * The process-wide client for REDIS_URL, created on first use.
 * Returns null when REDIS_URL isn't set (callers then use the in-memory
 * implementations or skip caching).
 */
export function getSharedRedisClient(): RedisClient | null {
  if (shared === undefined) {
    const url = process.env.REDIS_URL?.trim();
    shared = url ? createRedisClient(url, { name: "redis:shared" }) : null;
  }
  return shared;
}

/** Closes the shared client (graceful shutdown, tests). */
export async function closeSharedRedisClient(): Promise<void> {
  const client = shared;
  shared = undefined;
  if (!client) return;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

/**
 * Pings Redis with a short timeout (waiting for a connection that's still
 * being set up, e.g. right after start). Used by health checks.
 */
export async function pingRedis(client: RedisClient | null, timeoutMs = 1_000): Promise<"ok" | "down"> {
  if (!client) return "down";
  if (!(await waitForRedis(client, timeoutMs))) return "down";
  try {
    const pong = await Promise.race([
      client.ping(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("ping timeout")), timeoutMs).unref()),
    ]);
    return pong === "PONG" ? "ok" : "down";
  } catch {
    return "down";
  }
}

/** Resolves once the client is ready, or false after `timeoutMs` (e.g. at startup or in tests). */
export function waitForRedis(client: RedisClient, timeoutMs = 2_000): Promise<boolean> {
  if (isRedisReady(client)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      client.off("ready", onReady);
      resolve(false);
    }, timeoutMs);
    const onReady = () => {
      clearTimeout(timer);
      resolve(true);
    };
    client.once("ready", onReady);
  });
}
