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
  it("claims as processing for 5 min, then done for 24h once handled", async () => {
    setDedupStore(new RedisDedupStore(redis));
    const id = `msg_${randomUUID()}`;
    const key = `webhook:svix:${id}`;

    const first = await claimWebhookDelivery(id);
    expect(first.state).toBe("claimed");
    expect(await redis.get(key)).toBe("processing");
    expect(await redis.ttl(key)).toBeGreaterThan(DEDUP_IN_FLIGHT_SECONDS - 5);
    expect(await redis.ttl(key)).toBeLessThanOrEqual(DEDUP_IN_FLIGHT_SECONDS);
    // A repeat while the first is still being handled: in progress, not a duplicate.
    expect(await claimWebhookDelivery(id)).toEqual({ state: "processing" });

    if (first.state === "claimed") await first.handled();
    expect(await redis.get(key)).toBe("done");
    expect(await redis.ttl(key)).toBeGreaterThan(DEDUP_HANDLED_SECONDS - 5);
    expect(await claimWebhookDelivery(id)).toEqual({ state: "done" });
    await redis.del(key);
  });

  it("counts a key laneta-server wrote (value 1) as handled", async () => {
    setDedupStore(new RedisDedupStore(redis));
    const id = `msg_${randomUUID()}`;
    await redis.set(`webhook:svix:${id}`, "1", "EX", 60);
    expect(await claimWebhookDelivery(id)).toEqual({ state: "done" });
    await redis.del(`webhook:svix:${id}`);
  });

  it("a failed delivery frees its id for the retry", async () => {
    setDedupStore(new RedisDedupStore(redis));
    const id = `msg_${randomUUID()}`;

    const first = await claimWebhookDelivery(id);
    if (first.state === "claimed") await first.failed();
    expect(await redis.exists(`webhook:svix:${id}`)).toBe(0);
    const retry = await claimWebhookDelivery(id);
    expect(retry.state).toBe("claimed");
    if (retry.state === "claimed") await retry.failed();
  });

  it("handles the delivery when Redis is down", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setDedupStore(new RedisDedupStore(down));
    const claim = await claimWebhookDelivery("msg_down");
    expect(claim.state).toBe("claimed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("dedup unavailable for delivery msg_down"));
  });
});

describe("claimWebhookDelivery without Redis or with a failing store", () => {
  it("handles every delivery when there is no store", async () => {
    setDedupStore(null);
    expect((await claimWebhookDelivery("msg_1")).state).toBe("claimed");
    expect((await claimWebhookDelivery("msg_1")).state).toBe("claimed");
  });

  it("never throws when extending or releasing fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing: DedupStore = {
      claim: async () => "claimed",
      markDone: () => Promise.reject(new Error("READONLY")),
      release: () => Promise.reject(new Error("READONLY")),
    };
    setDedupStore(failing);
    const claim = await claimWebhookDelivery("msg_2");
    if (claim.state !== "claimed") throw new Error("expected a claim");
    await expect(claim.handled()).resolves.toBeUndefined();
    await expect(claim.failed()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("MemoryDedupStore", () => {
  it("reports processing, then done, and expires keys after their TTL", async () => {
    const store = new MemoryDedupStore();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    expect(await store.claim("k", 10)).toBe("claimed");
    expect(await store.claim("k", 10)).toBe("processing");
    await store.markDone("k", 10);
    expect(await store.claim("k", 10)).toBe("done");
    now.mockReturnValue(1_000_000 + 10_001);
    expect(await store.claim("k", 10)).toBe("claimed");
  });
});
