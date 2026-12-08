import { getSharedRedisClient, type RedisClient } from "@laneta/redis";

/**
 * Deduplication of signed webhook deliveries by svix-id, ported from
 * laneta-server routes/resendWebhook.js:
 *
 * 1. claim: SET webhook:svix:<id> "processing" NX EX 300.
 * 2. handled: SET it to "done" for 24h.
 * 3. failed (answering 500): delete the key so the provider's retry is handled.
 *
 * A delivery whose id is taken is either "done" (handled in the last 24h: skip it
 * with 200) or "processing" (an earlier attempt is still running, or crashed
 * mid-way). laneta-server answered 200 to both, which loses the event when that
 * earlier attempt then fails or never finishes: the provider stops retrying. A
 * "processing" id is answered with an error instead, so the provider retries later;
 * if the process crashed, the claim expires after 5 min and a later retry runs.
 *
 * It only saves repeated work: handlers must stay safe to repeat. Without Redis
 * (REDIS_URL unset, Redis down, a command error) every delivery is handled.
 */

/** Seconds a claim holds while the delivery is being handled. */
export const DEDUP_IN_FLIGHT_SECONDS = 300;
/** Seconds a handled delivery's id is remembered. */
export const DEDUP_HANDLED_SECONDS = 86_400;

/** What a claim found: the key was free (now ours), or another delivery's state. */
export type ClaimState = "claimed" | "processing" | "done";

const PROCESSING = "processing";
const DONE = "done";

export interface DedupStore {
  /** Sets the key to "processing" only if it doesn't exist. Otherwise reports its state. */
  claim(key: string, ttlSeconds: number): Promise<ClaimState>;
  /** Marks the key "done" for ttlSeconds. */
  markDone(key: string, ttlSeconds: number): Promise<void>;
  release(key: string): Promise<void>;
}

/** Any value other than "processing" (e.g. laneta-server's "1") counts as handled. */
function stateOf(value: string | null | undefined): ClaimState {
  // Gone between SET NX and GET (expired or released): treat it as in progress,
  // so the provider retries rather than the event being skipped.
  if (value == null || value === PROCESSING) return "processing";
  return "done";
}

export class RedisDedupStore implements DedupStore {
  constructor(private readonly redis: RedisClient) {}

  async claim(key: string, ttlSeconds: number): Promise<ClaimState> {
    if ((await this.redis.set(key, PROCESSING, "EX", ttlSeconds, "NX")) === "OK") return "claimed";
    return stateOf(await this.redis.get(key));
  }

  async markDone(key: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, DONE, "EX", ttlSeconds);
  }

  async release(key: string): Promise<void> {
    await this.redis.del(key);
  }
}

/** In-process store for tests. */
export class MemoryDedupStore implements DedupStore {
  private readonly keys = new Map<string, { value: string; expires: number }>();

  async claim(key: string, ttlSeconds: number): Promise<ClaimState> {
    const entry = this.keys.get(key);
    if (entry && entry.expires > Date.now()) return stateOf(entry.value);
    this.keys.set(key, { value: PROCESSING, expires: Date.now() + ttlSeconds * 1000 });
    return "claimed";
  }

  async markDone(key: string, ttlSeconds: number): Promise<void> {
    this.keys.set(key, { value: DONE, expires: Date.now() + ttlSeconds * 1000 });
  }

  async release(key: string): Promise<void> {
    this.keys.delete(key);
  }
}

let store: DedupStore | null | undefined;

function dedupStore(): DedupStore | null {
  if (store === undefined) {
    const redis = getSharedRedisClient();
    store = redis ? new RedisDedupStore(redis) : null;
  }
  return store;
}

/** Replaces the store (tests). null: no dedup. undefined: back to the default. */
export function setDedupStore(next: DedupStore | null | undefined): void {
  store = next;
}

export type DeliveryClaim =
  /** Handled in the last 24h: answer 200 and skip it. */
  | { state: "done" }
  /** An earlier attempt is still running (or crashed): answer an error so the provider retries later. */
  | { state: "processing" }
  | {
      state: "claimed";
      /** Call after handling succeeded: remembers the id for 24h. */
      handled(): Promise<void>;
      /** Call before answering an error: frees the id so the retry is handled. */
      failed(): Promise<void>;
    };

const noop = async () => {};
const unclaimed: DeliveryClaim = { state: "claimed", handled: noop, failed: noop };

/**
 * Claims a delivery by its svix-id. Never throws: when the store is missing or
 * fails, the delivery is handled (and a store error is logged).
 */
export async function claimWebhookDelivery(svixId: string, log = "[webhook-dedup]"): Promise<DeliveryClaim> {
  const current = dedupStore();
  if (!current) return unclaimed;

  const key = `webhook:svix:${svixId}`;
  try {
    const state = await current.claim(key, DEDUP_IN_FLIGHT_SECONDS);
    if (state !== "claimed") return { state };
  } catch (error) {
    console.warn(`${log} dedup unavailable for delivery ${svixId}, handling it anyway: ${(error as Error).message}`);
    return unclaimed;
  }

  const bestEffort = (step: string, run: () => Promise<void>) => async () => {
    try {
      await run();
    } catch (error) {
      console.warn(`${log} dedup ${step} failed for delivery ${svixId}: ${(error as Error).message}`);
    }
  };
  return {
    state: "claimed",
    handled: bestEffort("mark done", () => current.markDone(key, DEDUP_HANDLED_SECONDS)),
    failed: bestEffort("release", () => current.release(key)),
  };
}
