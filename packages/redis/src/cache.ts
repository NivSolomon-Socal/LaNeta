import type { RedisClient } from "./client";

/**
 * A JSON cache with expiry. Implementations never throw: when the backing
 * store is unavailable, reads miss and writes are skipped, so the caller just
 * loads from the source (like laneta-server's CacheService).
 */
export interface Cache {
  getJson<T>(key: string): Promise<T | null>;
  /** Stores `value` for `ttlSeconds`. Returns false if it couldn't be stored. */
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  /** Returns true if the key existed. */
  del(key: string): Promise<boolean>;
  /** Seconds left; -1 = no expiry, -2 = missing (Redis semantics). */
  ttl(key: string): Promise<number>;
  /** Deletes every key starting with `prefix`; returns how many were deleted. */
  deleteByPrefix(prefix: string): Promise<number>;
  /** Cached value, or `load()` stored for `ttlSeconds`. `load` errors propagate. */
  getOrSet<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T>;
}

type ErrorHandler = (operation: string, error: unknown) => void;

const warn: ErrorHandler = (operation, error) =>
  console.warn(`[cache] ${operation} failed: ${error instanceof Error ? error.message : String(error)}`);

/** Shared getOrSet: undefined and null are never cached, so they're always reloaded. */
async function getOrSetVia<T>(cache: Cache, key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const cached = await cache.getJson<T>(key);
  if (cached !== null) return cached;
  const value = await load();
  if (value !== undefined && value !== null) await cache.setJson(key, value, ttlSeconds);
  return value;
}

// SCAN MATCH treats * ? [ ] \ as patterns; escape them so a prefix matches literally.
function escapeGlob(text: string): string {
  return text.replace(/[*?[\]\\]/g, "\\$&");
}

/** Cache backed by Redis. `keyPrefix` namespaces every key (e.g. "laneta:"). */
export class RedisCache implements Cache {
  constructor(
    private readonly client: RedisClient,
    private readonly options: { keyPrefix?: string; onError?: ErrorHandler } = {},
  ) {}

  private key(key: string): string {
    return (this.options.keyPrefix ?? "") + key;
  }

  private fail(operation: string, error: unknown): void {
    (this.options.onError ?? warn)(operation, error);
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(this.key(key));
      return raw === null ? null : (JSON.parse(raw) as T);
    } catch (error) {
      this.fail(`get ${key}`, error);
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    try {
      await this.client.set(this.key(key), JSON.stringify(value), "EX", ttlSeconds);
      return true;
    } catch (error) {
      this.fail(`set ${key}`, error);
      return false;
    }
  }

  async del(key: string): Promise<boolean> {
    try {
      return (await this.client.del(this.key(key))) > 0;
    } catch (error) {
      this.fail(`del ${key}`, error);
      return false;
    }
  }

  async ttl(key: string): Promise<number> {
    try {
      return await this.client.ttl(this.key(key));
    } catch (error) {
      this.fail(`ttl ${key}`, error);
      return -2;
    }
  }

  async deleteByPrefix(prefix: string): Promise<number> {
    let deleted = 0;
    try {
      // SCAN in batches, so a big cache never blocks Redis (unlike KEYS).
      const stream = this.client.scanStream({ match: `${escapeGlob(this.key(prefix))}*`, count: 100 });
      for await (const keys of stream as AsyncIterable<string[]>) {
        if (keys.length > 0) deleted += await this.client.unlink(...keys);
      }
    } catch (error) {
      this.fail(`deleteByPrefix ${prefix}`, error);
    }
    return deleted;
  }

  getOrSet<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    return getOrSetVia(this, key, ttlSeconds, load);
  }
}

/** In-process cache with the same behavior. For tests and for running without Redis. */
export class MemoryCache implements Cache {
  private readonly entries = new Map<string, { json: string; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  private live(key: string) {
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  async getJson<T>(key: string): Promise<T | null> {
    const entry = this.live(key);
    return entry ? (JSON.parse(entry.json) as T) : null;
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    this.entries.set(key, { json: JSON.stringify(value), expiresAt: this.now() + ttlSeconds * 1000 });
    return true;
  }

  async del(key: string): Promise<boolean> {
    return this.live(key) !== undefined && this.entries.delete(key);
  }

  async ttl(key: string): Promise<number> {
    const entry = this.live(key);
    return entry ? Math.ceil((entry.expiresAt - this.now()) / 1000) : -2;
  }

  async deleteByPrefix(prefix: string): Promise<number> {
    let deleted = 0;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix) && this.live(key) && this.entries.delete(key)) deleted++;
    }
    return deleted;
  }

  getOrSet<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    return getOrSetVia(this, key, ttlSeconds, load);
  }
}
