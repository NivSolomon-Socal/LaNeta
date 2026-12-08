import { afterEach, describe, expect, it } from "vitest";
import { closeSharedRedisClient, createRedisClient, getSharedRedisClient, isRedisReady, pingRedis } from "./client";
import { testRedisUrl } from "./test/test-redis-url";

const savedUrl = process.env.REDIS_URL;
afterEach(async () => {
  await closeSharedRedisClient();
  if (savedUrl === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = savedUrl;
});

describe("pingRedis", () => {
  it("ok when Redis answers", async () => {
    const client = createRedisClient(testRedisUrl());
    expect(await pingRedis(client)).toBe("ok");
    expect(isRedisReady(client)).toBe(true);
    client.disconnect();
  });

  it("down when Redis is unreachable or there's no client", async () => {
    const client = createRedisClient("redis://localhost:6390/15");
    expect(await pingRedis(client)).toBe("down");
    expect(isRedisReady(client)).toBe(false);
    expect(await pingRedis(null)).toBe("down");
    client.disconnect();
  });
});

describe("getSharedRedisClient", () => {
  it("is null without REDIS_URL", () => {
    delete process.env.REDIS_URL;
    expect(getSharedRedisClient()).toBeNull();
  });

  it("creates one client for REDIS_URL and reuses it", async () => {
    process.env.REDIS_URL = testRedisUrl();
    const a = getSharedRedisClient();
    expect(a).not.toBeNull();
    expect(getSharedRedisClient()).toBe(a);
    expect(await pingRedis(a)).toBe("ok");
  });
});

describe("createRedisClient", () => {
  it("runs commands sent while the first connection is still opening", async () => {
    const client = createRedisClient(testRedisUrl());
    expect(isRedisReady(client)).toBe(false);
    expect(await client.ping()).toBe("PONG"); // queued, then sent once connected
    client.disconnect();
  });

  it("fails fast once Redis is known to be unreachable", async () => {
    const client = createRedisClient("redis://localhost:6390/15");
    await new Promise((resolve) => client.once("error", resolve));
    const started = Date.now();
    await expect(client.ping()).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(100);
    client.disconnect();
  });
});

describe("createRedisClient({ blocking: true })", () => {
  it("has the options BullMQ requires and no command timeout", () => {
    const client = createRedisClient(testRedisUrl(), { blocking: true });
    expect(client.options.maxRetriesPerRequest).toBeNull();
    expect(client.options.commandTimeout).toBeUndefined();
    client.disconnect();
  });

  it("keeps queueing commands while Redis is unreachable instead of failing them", async () => {
    const client = createRedisClient("redis://localhost:6390/15", { blocking: true });
    await new Promise((resolve) => client.once("error", resolve));
    const outcome = await Promise.race([
      client.ping().then(
        () => "answered",
        () => "failed",
      ),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 300)),
    ]);
    expect(outcome).toBe("still waiting");
    expect(client.options.enableOfflineQueue).toBe(true);
    client.disconnect();
  });
});
