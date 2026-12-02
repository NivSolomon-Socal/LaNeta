import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRedisClient, waitForRedis } from "./client";
import { MemoryRateLimiter, RedisRateLimiter, type RateLimiter } from "./rate-limiter";
import { testRedisUrl } from "./test/test-redis-url";

const client = createRedisClient(testRedisUrl(), { name: "redis:test" });
const downClient = createRedisClient("redis://localhost:6390/15", { name: "redis:down-test" });
beforeAll(async () => {
  if (!(await waitForRedis(client))) throw new Error("test Redis not ready");
});
afterAll(() => {
  client.disconnect();
  downClient.disconnect();
});

// A controllable clock, starting 10 s into a 60 s window.
function clock() {
  const c = { now: 60_000 * 1_000_000 + 10_000 };
  return { c, now: () => c.now };
}

describe.each<[string, (now: () => number) => RateLimiter]>([
  ["RedisRateLimiter", (now) => new RedisRateLimiter(client, { keyPrefix: `test:${randomUUID()}:`, now })],
  ["MemoryRateLimiter", (now) => new MemoryRateLimiter(now)],
])("%s", (_name, make) => {
  it("allows `limit` hits per window, then blocks", async () => {
    const { now } = clock();
    const limiter = make(now);
    const results = [];
    for (let i = 0; i < 11; i++) results.push(await limiter.hit("ip:1.2.3.4", 10, 60));

    expect(results.slice(0, 10).every((r) => r.allowed)).toBe(true);
    expect(results.map((r) => r.remaining)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0]);
    expect(results[10]).toMatchObject({ allowed: false, limit: 10, remaining: 0, retryAfter: 50 });
  });

  it("starts counting again in the next window", async () => {
    const { c, now } = clock();
    const limiter = make(now);
    for (let i = 0; i < 3; i++) await limiter.hit("k", 2, 60);
    expect((await limiter.hit("k", 2, 60)).allowed).toBe(false);

    c.now += 50_000; // next window
    expect(await limiter.hit("k", 2, 60)).toMatchObject({ allowed: true, remaining: 1, retryAfter: 60 });
  });

  it("counts keys separately", async () => {
    const { now } = clock();
    const limiter = make(now);
    expect((await limiter.hit("user:a", 1, 60)).allowed).toBe(true);
    expect((await limiter.hit("user:a", 1, 60)).allowed).toBe(false);
    expect((await limiter.hit("user:b", 1, 60)).allowed).toBe(true);
  });

  it("counts 50 simultaneous hits exactly", async () => {
    const { now } = clock();
    const limiter = make(now);
    const results = await Promise.all(Array.from({ length: 50 }, () => limiter.hit("burst", 30, 60)));
    expect(results.filter((r) => r.allowed)).toHaveLength(30);
  });
});

describe("RedisRateLimiter keys", () => {
  it("expire with the window", async () => {
    const prefix = `test:${randomUUID()}:`;
    await new RedisRateLimiter(client, { keyPrefix: prefix }).hit("k", 5, 60);
    const [key] = await client.keys(`${prefix}*`);
    const ttl = await client.ttl(key!);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });
});

describe("RedisRateLimiter when Redis is down", () => {
  it("lets requests through quickly (fail open)", async () => {
    const limiter = new RedisRateLimiter(downClient);
    const started = Date.now();
    const results = await Promise.all(Array.from({ length: 20 }, () => limiter.hit("k", 1, 60)));
    expect(results.every((r) => r.allowed && r.failedOpen)).toBe(true);
    expect(Date.now() - started).toBeLessThan(200);
  });
});
