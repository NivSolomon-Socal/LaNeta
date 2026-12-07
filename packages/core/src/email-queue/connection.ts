import { Redis } from "ioredis";

// Redis connections for BullMQ. They can't reuse the fail-fast clients of
// @laneta/redis and @laneta/core/realtime:
// - the worker's connection must have maxRetriesPerRequest: null (BullMQ refuses
//   anything else for its blocking commands) and should wait out a Redis outage
//   instead of erroring, so it keeps the default offline queue;
// - the producer's connection is the opposite: it must fail fast so a caller
//   learns right away that its email was not queued.
// Each is a separate connection: BullMQ also opens its own duplicates for blocking reads.

function logErrors(client: Redis, name: string): Redis {
  let lastError: string | undefined;
  client.on("error", (error: Error & { code?: string }) => {
    const message = error.message || error.code || error.name;
    if (message === lastError) return;
    lastError = message;
    console.warn(`[${name}] redis connection error: ${message}`);
  });
  client.on("ready", () => {
    if (lastError) console.info(`[${name}] redis reconnected`);
    lastError = undefined;
  });
  return client;
}

/** Connection for a BullMQ Worker (apps/worker). Retries forever while Redis is down. */
export function createWorkerConnection(url: string, name = "email-worker"): Redis {
  return logErrors(new Redis(url, { connectionName: name, maxRetriesPerRequest: null }), name);
}

/**
 * Connection for the producer (any app that enqueues). Commands fail instead of
 * queueing while Redis is unreachable; it keeps reconnecting in the background.
 */
export function createProducerConnection(url: string, name = "email-queue"): Redis {
  return logErrors(
    new Redis(url, {
      connectionName: name,
      connectTimeout: 2_000,
      commandTimeout: 5_000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
    }),
    name,
  );
}

/** Resolves true once the client is ready, false after `timeoutMs`. */
export function waitUntilReady(client: Redis, timeoutMs: number): Promise<boolean> {
  if (client.status === "ready") return Promise.resolve(true);
  return new Promise((resolve) => {
    const onReady = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      client.off("ready", onReady);
      resolve(false);
    }, timeoutMs);
    client.once("ready", onReady);
  });
}
