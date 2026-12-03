import { afterEach, describe, expect, it } from "vitest";
import { closeSharedRedisClient } from "@laneta/redis";
import { checkRedis } from "./redis-health";

const saved = process.env.REDIS_URL;
afterEach(async () => {
  await closeSharedRedisClient();
  if (saved === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = saved;
});

describe("checkRedis", () => {
  it("disabled without REDIS_URL", async () => {
    delete process.env.REDIS_URL;
    expect(await checkRedis()).toBe("disabled");
  });

  it("down when nothing answers", async () => {
    process.env.REDIS_URL = "redis://localhost:6390/15";
    expect(await checkRedis()).toBe("down");
  });
});
