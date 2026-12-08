import { randomUUID } from "node:crypto";
import { createRedisClient } from "@laneta/redis";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  claimWebhookDelivery,
  DEDUP_HANDLED_SECONDS,
  DEDUP_IN_FLIGHT_SECONDS,
  MemoryDedupStore,
  RedisDedupStore,
  setDedupStore,
  type DedupStore,
} from "./webhook-dedup";

// Redis database 15 only, like the @laneta/redis tests.
const redis = createRedisClient(process.env.TEST_REDIS_URL?.trim() || "redis://localhost:6379/15", { name: "redis:dedup-test" });
const down = createRedisClient("redis://localhost:6390/15", { name: "redis:dedup-down-test" });

afterEach(() => {
  setDedupStore(undefined);
  vi.restoreAllMocks();
});
afterAll(async () => {
  redis.disconnect();
  down.disconnect();
});

describe("claimWebhookDelivery with Redis", () => {
  it("claims for 5 min, skips a second claim, remembers a handled delivery for 24h", async () => {
    setDedupStore(new RedisDedupStore(redis));
    const id = `msg_${randomUUID()}`;
    const key = `webhook:svix:${id}`;

    const first = await claimWebhookDelivery(id);
    expect(first.duplicate).toBe(false);
    expect(await redis.ttl(key)).toBeGreaterThan(DEDUP_IN_FLIGHT_SECONDS - 5);
    expect(await redis.ttl(key)).toBeLessThanOrEqual(DEDUP_IN_FLIGHT_SECONDS);
    expect(await claimWebhookDelivery(id)).toEqual({ duplicate: true });

    if (!first.duplicate) await first.handled();
    expect(await redis.ttl(key)).toBeGreaterThan(DEDUP_HANDLED_SECONDS - 5);
    expect(await claimWebhookDelivery(id)).toEqual({ duplicate: true });
    await redis.del(key);
  });

  it("a failed delivery frees its id for the retry", async () => {
    setDedupStore(new RedisDedupStore(redis));
    const id = `msg_${randomUUID()}`;

    const first = await claimWebhookDelivery(id);
    if (!first.duplicate) await first.failed();
    expect(await redis.exists(`webhook:svix:${id}`)).toBe(0);
    const retry = await claimWebhookDelivery(id);
    expect(retry.duplicate).toBe(false);
    if (!retry.duplicate) await retry.failed();
  });

  it("handles the delivery when Redis is down", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setDedupStore(new RedisDedupStore(down));
    const claim = await claimWebhookDelivery("msg_down");
    expect(claim.duplicate).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("dedup unavailable for delivery msg_down"));
  });
});

describe("claimWebhookDelivery without Redis or with a failing store", () => {
  it("handles every delivery when there is no store", async () => {
    setDedupStore(null);
    expect((await claimWebhookDelivery("msg_1")).duplicate).toBe(false);
    expect((await claimWebhookDelivery("msg_1")).duplicate).toBe(false);
  });

  it("never throws when extending or releasing fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing: DedupStore = {
      claim: async () => true,
      extend: () => Promise.reject(new Error("READONLY")),
      release: () => Promise.reject(new Error("READONLY")),
    };
    setDedupStore(failing);
    const claim = await claimWebhookDelivery("msg_2");
    if (claim.duplicate) throw new Error("expected a claim");
    await expect(claim.handled()).resolves.toBeUndefined();
    await expect(claim.failed()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("MemoryDedupStore", () => {
  it("expires claims after their TTL", async () => {
    const store = new MemoryDedupStore();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    expect(await store.claim("k", 10)).toBe(true);
    expect(await store.claim("k", 10)).toBe(false);
    now.mockReturnValue(1_000_000 + 10_001);
    expect(await store.claim("k", 10)).toBe(true);
  });
});
