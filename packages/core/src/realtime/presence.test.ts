import { describe, expect, it } from "vitest";
import type { RedisClient } from "@laneta/redis";
import { getSocketCountsByUser } from "./presence";

// Just the sorted-set calls presence uses, over an in-memory map (member -> expiry ms).
function fakeRedis(entries: Record<string, number>) {
  const set = new Map(Object.entries(entries));
  return {
    async zremrangebyscore(_key: string, _min: string, max: number) {
      for (const [m, score] of set) if (score <= max) set.delete(m);
      return 0;
    },
    async zrangebyscore(_key: string, min: string) {
      const after = Number(min.slice(1));
      return [...set].filter(([, score]) => score > after).map(([m]) => m);
    },
  } as unknown as RedisClient;
}

describe("getSocketCountsByUser", () => {
  it("counts each user's live sockets from one read and leaves out expired ones", async () => {
    const now = 1_000_000;
    const redis = fakeRedis({
      "user_a|s1": now + 10_000,
      "user_a|s2": now + 20_000,
      "user_b|s3": now + 5_000,
      "user_c|s4": now - 1, // expired
    });
    expect(await getSocketCountsByUser(redis, now)).toEqual({ user_a: 2, user_b: 1 });
  });

  it("is empty when nobody is connected", async () => {
    expect(await getSocketCountsByUser(fakeRedis({}), 5)).toEqual({});
  });
});
