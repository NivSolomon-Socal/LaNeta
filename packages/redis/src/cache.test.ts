import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryCache, RedisCache, type Cache } from "./cache";
import { createRedisClient, waitForRedis } from "./client";
import { testRedisUrl } from "./test/test-redis-url";

const client = createRedisClient(testRedisUrl(), { name: "redis:test" });
// Nothing listens on this port: every command fails, like Redis being down.
const downClient = createRedisClient("redis://localhost:6390/15", { name: "redis:down-test" });
beforeAll(async () => {
  if (!(await waitForRedis(client))) throw new Error("test Redis not ready");
});
afterAll(() => {
  client.disconnect();
  downClient.disconnect();
});

// The same contract for both implementations; each run gets its own namespace.
describe.each<[string, () => Cache]>([
  ["RedisCache", () => new RedisCache(client, { keyPrefix: `test:${randomUUID()}:` })],
  ["MemoryCache", () => new MemoryCache()],
])("%s", (_name, make) => {
  it("stores and reads JSON values", async () => {
    const cache = make();
    const value = { events: [{ id: 1, odds: 1.95 }], name: "Liga MX", live: false };
    expect(await cache.setJson("k", value, 60)).toBe(true);
    expect(await cache.getJson("k")).toEqual(value);
  });

  it("misses unknown keys", async () => {
    expect(await make().getJson("nope")).toBeNull();
  });

  it("reports ttl and deletes", async () => {
    const cache = make();
    await cache.setJson("k", 1, 120);
    const ttl = await cache.ttl("k");
    expect(ttl).toBeGreaterThan(110);
    expect(ttl).toBeLessThanOrEqual(120);
    expect(await cache.del("k")).toBe(true);
    expect(await cache.del("k")).toBe(false);
    expect(await cache.ttl("k")).toBe(-2);
  });

  it("deletes by prefix only", async () => {
    const cache = make();
    for (let i = 0; i < 250; i++) await cache.setJson(`caliente:${i}`, i, 60);
    await cache.setJson("top-events:1", 1, 60);
    await cache.setJson("caliente*literal", 1, 60);

    expect(await cache.deleteByPrefix("caliente:")).toBe(250);
    expect(await cache.getJson("top-events:1")).toBe(1);
    expect(await cache.getJson("caliente*literal")).toBe(1); // "*" in a key isn't a wildcard
  });

  it("getOrSet loads once, then serves from cache", async () => {
    const cache = make();
    const load = vi.fn(async () => ({ fresh: true }));
    expect(await cache.getOrSet("g", 60, load)).toEqual({ fresh: true });
    expect(await cache.getOrSet("g", 60, load)).toEqual({ fresh: true });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("getOrSet doesn't cache null, and passes load errors through", async () => {
    const cache = make();
    const load = vi.fn(async () => null);
    await cache.getOrSet("n", 60, load);
    await cache.getOrSet("n", 60, load);
    expect(load).toHaveBeenCalledTimes(2);

    await expect(cache.getOrSet("e", 60, () => Promise.reject(new Error("caliente down")))).rejects.toThrow("caliente down");
  });
});

describe("MemoryCache expiry", () => {
  it("expires entries after their ttl", async () => {
    let now = 1_000_000;
    const cache = new MemoryCache(() => now);
    await cache.setJson("k", "v", 10);
    now += 9_999;
    expect(await cache.getJson("k")).toBe("v");
    now += 1;
    expect(await cache.getJson("k")).toBeNull();
  });
});

describe("RedisCache expiry", () => {
  it("lets Redis expire the key", async () => {
    const cache = new RedisCache(client, { keyPrefix: `test:${randomUUID()}:` });
    await cache.setJson("k", "v", 1);
    await new Promise((r) => setTimeout(r, 1_100));
    expect(await cache.getJson("k")).toBeNull();
  });
});

describe("RedisCache when Redis is down", () => {
  const errors: string[] = [];
  const cache = new RedisCache(downClient, { onError: (op) => errors.push(op) });

  it("misses, skips writes and never throws", async () => {
    expect(await cache.getJson("k")).toBeNull();
    expect(await cache.setJson("k", 1, 60)).toBe(false);
    expect(await cache.del("k")).toBe(false);
    expect(await cache.ttl("k")).toBe(-2);
    expect(await cache.deleteByPrefix("k")).toBe(0);
    expect(errors).toEqual(["get k", "set k", "del k", "ttl k", "deleteByPrefix k"]);
  });

  it("getOrSet falls back to the source", async () => {
    expect(await cache.getOrSet("k", 60, async () => "from source")).toBe("from source");
  });

  it("fails fast instead of waiting for a connection", async () => {
    const started = Date.now();
    await cache.getJson("k");
    expect(Date.now() - started).toBeLessThan(200);
  });
});
