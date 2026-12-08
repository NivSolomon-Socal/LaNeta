import { randomUUID } from "node:crypto";
import type { RedisClient } from "@laneta/redis";

/**
 * A lease that lets only one process run a job at a time: a second worker
 * replica, or a restarted worker while the old one is still finishing, skips
 * the run instead of doing the work twice (laneta-server ran one process and
 * relied on an in-memory `isRunning` flag).
 */
export interface JobLock {
  /** A token if the lock was taken, null if someone else holds it. Throws if the store is unreachable. */
  acquire(key: string, ttlMs: number): Promise<string | null>;
  /** Releases the lock only if `token` still owns it (an expired lease taken over by another process is left alone). */
  release(key: string, token: string): Promise<void>;
}

// Delete only if the value is still our token.
const RELEASE_SCRIPT = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

/** Redis lease: `SET key token NX PX ttl`. Use a fail-fast client so a Redis outage skips the run instead of hanging it. */
export function redisLock(redis: RedisClient): JobLock {
  return {
    async acquire(key, ttlMs) {
      const token = randomUUID();
      const result = await redis.set(key, token, "PX", ttlMs, "NX");
      return result === "OK" ? token : null;
    },
    async release(key, token) {
      await redis.eval(RELEASE_SCRIPT, 1, key, token);
    },
  };
}

/** In-process lease, for tests. */
export function memoryLock(now: () => number = Date.now): JobLock {
  const held = new Map<string, { token: string; until: number }>();
  return {
    async acquire(key, ttlMs) {
      const current = held.get(key);
      if (current && current.until > now()) return null;
      const token = randomUUID();
      held.set(key, { token, until: now() + ttlMs });
      return token;
    },
    async release(key, token) {
      if (held.get(key)?.token === token) held.delete(key);
    },
  };
}
