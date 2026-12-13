import { describe, expect, it } from "vitest";
import { rateLimit } from "../../src/middleware/rateLimit";
import type { RedisClient } from "../../src/lib/redis";

/** A Redis with just INCR and EXPIRE, in memory. */
function fakeRedis(options: { fail?: boolean } = {}) {
  const counts = new Map<string, number>();
  const expires = new Map<string, number>();
  const client = {
    incr: async (key: string) => {
      if (options.fail) throw new Error("redis down");
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return n;
    },
    expire: async (key: string, seconds: number) => {
      expires.set(key, seconds);
      return 1;
    },
  };
  return { redis: client as unknown as RedisClient, counts, expires };
}

async function run(limit: ReturnType<typeof rateLimit>, from: { id: number } | undefined, times: number) {
  let passed = 0;
  for (let i = 0; i < times; i++) await limit({ from } as never, async () => void passed++);
  return passed;
}

describe("rateLimit", () => {
  it("drops updates over the per-minute limit", async () => {
    const { redis } = fakeRedis();
    expect(await run(rateLimit({ perMinute: 3, perHour: 10, redis: () => redis }), { id: 1 }, 5)).toBe(3);
  });

  it("drops updates over the per-hour limit", async () => {
    const { redis } = fakeRedis();
    expect(await run(rateLimit({ perMinute: 10, perHour: 2, redis: () => redis }), { id: 1 }, 5)).toBe(2);
  });

  it("counts each user on their own, and sets the windows on the first update", async () => {
    const { redis, expires } = fakeRedis();
    const limit = rateLimit({ perMinute: 1, perHour: 10, redis: () => redis });
    expect(await run(limit, { id: 1 }, 3)).toBe(1);
    expect(await run(limit, { id: 2 }, 3)).toBe(1);
    expect(expires.get("bot:rate:min:1")).toBe(60);
    expect(expires.get("bot:rate:hour:1")).toBe(3600);
  });

  it("lets everything through without a user, without Redis, or when Redis fails", async () => {
    const { redis } = fakeRedis();
    expect(await run(rateLimit({ perMinute: 1, perHour: 1, redis: () => redis }), undefined, 3)).toBe(3);
    expect(await run(rateLimit({ perMinute: 1, perHour: 1, redis: () => null }), { id: 1 }, 3)).toBe(3);
    const down = fakeRedis({ fail: true }).redis;
    expect(await run(rateLimit({ perMinute: 1, perHour: 1, redis: () => down }), { id: 1 }, 3)).toBe(3);
  });
});
