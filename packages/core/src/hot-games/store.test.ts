import { randomUUID } from "node:crypto";
import { createRedisClient, type RedisClient } from "@laneta/redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALERTED_KEEP_AFTER_START_MS, redisAlertedGamesStore } from "./store";

/**
 * The Redis store against a real Redis: set TEST_REDIS_URL (e.g. redis://127.0.0.1:6379/15).
 * Without it the suite is skipped. Each test uses its own vendor, so its keys are unique.
 */
const url = process.env.TEST_REDIS_URL;
const d = url ? describe : describe.skip;
const now = new Date("2026-12-09T15:00:00Z");

d("redisAlertedGamesStore", () => {
  let redis: RedisClient;
  const vendors: string[] = [];
  const vendor = () => {
    const name = `test-${randomUUID()}`;
    vendors.push(name);
    return name;
  };
  beforeAll(() => {
    redis = createRedisClient(url as string);
  });
  afterAll(async () => {
    const keys = vendors.flatMap((name) => [`hot-games:alerted:${name}`, `hot-games:alerted:${name}:seeded`]);
    if (keys.length > 0) await redis.del(...keys);
    redis.disconnect();
  });

  it("is not seeded until marked, and the marker survives an emptied set", async () => {
    const name = vendor();
    const store = redisAlertedGamesStore(redis, name);
    expect(await store.isSeeded()).toBe(false);
    await store.markSeeded();
    expect(await store.isSeeded()).toBe(true);
    expect(await store.alertedIds()).toEqual(new Set());
    expect(await redis.exists(`hot-games:alerted:${name}`)).toBe(0);
  });

  it("stores ids scored by start time and prunes games a day after they started", async () => {
    const name = vendor();
    const store = redisAlertedGamesStore(redis, name);
    await store.add(
      [
        { id: "future", start_time: "2026-12-14T20:00:00Z" },
        { id: "past", start_time: new Date(now.getTime() - ALERTED_KEEP_AFTER_START_MS - 60_000).toISOString() },
        { id: "unknown", start_time: "tbd" },
      ],
      now,
    );
    expect([...(await store.alertedIds())].sort()).toEqual(["future", "unknown"]);
    expect(Number(await redis.zscore(`hot-games:alerted:${name}`, "future"))).toBe(Date.parse("2026-12-14T20:00:00Z"));
    // An empty add still prunes.
    await store.add([], new Date("2026-12-16T00:00:00Z"));
    expect([...(await store.alertedIds())]).toEqual(["unknown"]);
  });

  it("keeps vendors apart", async () => {
    const a = redisAlertedGamesStore(redis, vendor());
    const b = redisAlertedGamesStore(redis, vendor());
    await a.add([{ id: "1", start_time: "2026-12-14T20:00:00Z" }], now);
    await a.markSeeded();
    expect(await b.alertedIds()).toEqual(new Set());
    expect(await b.isSeeded()).toBe(false);
  });
});
