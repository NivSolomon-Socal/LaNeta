import { getSharedRedisClient, type RedisClient } from "@laneta/redis";

/**
 * Deduplication of signed webhook deliveries by svix-id, ported from
 * laneta-server routes/resendWebhook.js:
 *
 * 1. claim: SET webhook:svix:<id> NX EX 300. Taken: a delivery with this id is
 *    being handled or was handled in the last 24h, so skip it.
 * 2. handled: extend the key to 24h.
 * 3. failed (answering 500): delete the key so the provider's retry is handled.
 *
 * It only saves repeated work: handlers must stay safe to repeat. Without Redis
 * (REDIS_URL unset, Redis down, a command error) every delivery is handled.
 */

/** Seconds a claim holds while the delivery is being handled. */
export const DEDUP_IN_FLIGHT_SECONDS = 300;
/** Seconds a handled delivery's id is remembered. */
export const DEDUP_HANDLED_SECONDS = 86_400;

export interface DedupStore {
  /** Sets the key only if it doesn't exist. True if this call set it. */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
  extend(key: string, ttlSeconds: number): Promise<void>;
  release(key: string): Promise<void>;
}

export class RedisDedupStore implements DedupStore {
  constructor(private readonly redis: RedisClient) {}

  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    return (await this.redis.set(key, "1", "EX", ttlSeconds, "NX")) === "OK";
  }

  async extend(key: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, "1", "EX", ttlSeconds);
  }

  async release(key: string): Promise<void> {
    await this.redis.del(key);
  }
}

/** In-process store for tests. */
export class MemoryDedupStore implements DedupStore {
  private readonly keys = new Map<string, number>();

  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    const expires = this.keys.get(key);
    if (expires !== undefined && expires > Date.now()) return false;
    this.keys.set(key, Date.now() + ttlSeconds * 1000);
    return true;
  }

  async extend(key: string, ttlSeconds: number): Promise<void> {
    this.keys.set(key, Date.now() + ttlSeconds * 1000);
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
  | { duplicate: true }
  | {
      duplicate: false;
      /** Call after handling succeeded: remembers the id for 24h. */
      handled(): Promise<void>;
      /** Call before answering an error: frees the id so the retry is handled. */
      failed(): Promise<void>;
    };

const noop = async () => {};

/**
 * Claims a delivery by its svix-id. Never throws: when the store is missing or
 * fails, the delivery is handled (and a store error is logged).
 */
export async function claimWebhookDelivery(svixId: string, log = "[webhook-dedup]"): Promise<DeliveryClaim> {
  const current = dedupStore();
  if (!current) return { duplicate: false, handled: noop, failed: noop };

  const key = `webhook:svix:${svixId}`;
  try {
    if (!(await current.claim(key, DEDUP_IN_FLIGHT_SECONDS))) return { duplicate: true };
  } catch (error) {
    console.warn(`${log} dedup unavailable for delivery ${svixId}, handling it anyway: ${(error as Error).message}`);
    return { duplicate: false, handled: noop, failed: noop };
  }

  const bestEffort = (step: string, run: () => Promise<void>) => async () => {
    try {
      await run();
    } catch (error) {
      console.warn(`${log} dedup ${step} failed for delivery ${svixId}: ${(error as Error).message}`);
    }
  };
  return {
    duplicate: false,
    handled: bestEffort("extend", () => current.extend(key, DEDUP_HANDLED_SECONDS)),
    failed: bestEffort("release", () => current.release(key)),
  };
}
