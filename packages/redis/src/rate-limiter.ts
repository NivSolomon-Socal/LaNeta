import type { RedisClient } from "./client";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  /** Requests left in the current window. */
  remaining: number;
  /** Seconds until the current window ends. */
  retryAfter: number;
  /**
   * True when Redis was unavailable and the in-process fallback counted the
   * request instead (limits then apply per instance, not across instances).
   */
  fallback?: boolean;
}

/**
 * Fixed-window rate limiter: at most `limit` hits per `windowSeconds` for a key.
 * Implementations never throw. When Redis is unavailable, RedisRateLimiter
 * counts in process instead (laneta-server let every request through).
 */
export interface RateLimiter {
  hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

function windowOf(now: number, windowSeconds: number) {
  const windowMs = windowSeconds * 1000;
  const index = Math.floor(now / windowMs);
  return { index, retryAfter: Math.max(1, Math.ceil(((index + 1) * windowMs - now) / 1000)) };
}

function result(count: number, limit: number, retryAfter: number): RateLimitResult {
  return { allowed: count <= limit, limit, remaining: Math.max(0, limit - count), retryAfter };
}

// Atomic increment; the expiry is set with the first hit of each window.
const INCR_WITH_EXPIRE = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return current`;

/**
 * Rate limiter backed by Redis, shared by every server instance.
 * While Redis is unavailable it falls back to an in-process limiter, so limits
 * still hold per instance (an outage never leaves the API unprotected).
 */
export class RedisRateLimiter implements RateLimiter {
  private lastWarning = 0;
  private readonly fallback: RateLimiter;

  constructor(
    private readonly client: RedisClient,
    private readonly options: { keyPrefix?: string; now?: () => number; fallback?: RateLimiter } = {},
  ) {
    this.fallback = options.fallback ?? new MemoryRateLimiter(options.now);
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const { index, retryAfter } = windowOf((this.options.now ?? Date.now)(), windowSeconds);
    const redisKey = `${this.options.keyPrefix ?? ""}${key}:${index}`;
    try {
      const count = Number(await this.client.eval(INCR_WITH_EXPIRE, 1, redisKey, String(windowSeconds)));
      return result(count, limit, retryAfter);
    } catch (error) {
      // At most one warning a minute while Redis is down, not one per request.
      const now = Date.now();
      if (now - this.lastWarning >= 60_000) {
        this.lastWarning = now;
        console.warn(`[rate-limit] Redis unavailable, counting per instance: ${(error as Error).message}`);
      }
      return { ...(await this.fallback.hit(key, limit, windowSeconds)), fallback: true };
    }
  }
}

/** How often MemoryRateLimiter drops entries whose window has ended. */
const SWEEP_INTERVAL_MS = 60_000;

/**
 * In-process limiter with the same behavior. Counts only within one process,
 * so use it for tests and local runs without Redis, not for production.
 * Entries whose window has ended are dropped at most once a minute, so memory
 * follows the callers active right now, not every caller since startup.
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly counts = new Map<string, { window: number; windowSeconds: number; count: number }>();
  private lastSweep: number;

  constructor(private readonly now: () => number = Date.now) {
    this.lastSweep = now();
  }

  /** Number of tracked keys (tests). */
  get size(): number {
    return this.counts.size;
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const now = this.now();
    this.sweep(now);
    const { index, retryAfter } = windowOf(now, windowSeconds);
    const mapKey = `${windowSeconds}:${key}`;
    const entry = this.counts.get(mapKey);
    const count = entry && entry.window === index ? entry.count + 1 : 1;
    this.counts.set(mapKey, { window: index, windowSeconds, count });
    return result(count, limit, retryAfter);
  }

  private sweep(now: number): void {
    if (now - this.lastSweep < SWEEP_INTERVAL_MS) return;
    this.lastSweep = now;
    for (const [mapKey, entry] of this.counts) {
      if (entry.window < windowOf(now, entry.windowSeconds).index) this.counts.delete(mapKey);
    }
  }
}
