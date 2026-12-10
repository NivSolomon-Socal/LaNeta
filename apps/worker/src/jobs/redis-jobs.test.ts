import { randomUUID } from "node:crypto";
import { createRedisClient, type RedisClient } from "@laneta/redis";
import { Queue } from "bullmq";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCronRunner } from "./cron";
import { redisLock } from "./lock";
import { createQueueConsumers, type QueueConsumer } from "./queues";

/**
 * The Redis lock and the BullMQ consumers against a real Redis: set TEST_REDIS_URL
 * (e.g. redis://127.0.0.1:6379/15). Without it the suite is skipped. Keys and
 * queue names are unique per run, so other suites sharing the database are safe.
 */
const url = process.env.TEST_REDIS_URL;
const d = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const unique = (name: string) => `test-${name}-${randomUUID()}`;

d("redisLock", () => {
  let redis: RedisClient;
  beforeAll(() => {
    redis = createRedisClient(url as string);
  });
  afterAll(() => redis.disconnect());

  it("only one holder at a time; released only by its owner", async () => {
    const lock = redisLock(redis);
    const key = unique("lock");
    const token = await lock.acquire(key, 10_000);
    expect(token).toBeTruthy();
    expect(await lock.acquire(key, 10_000)).toBeNull();
    await lock.release(key, "someone-else");
    expect(await lock.acquire(key, 10_000)).toBeNull();
    await lock.release(key, token as string);
    expect(await lock.acquire(key, 10_000)).toBeTruthy();
    await redis.del(key);
  });

  it("expires after its TTL, so a crashed holder doesn't block the job forever", async () => {
    const lock = redisLock(redis);
    const key = unique("lock");
    expect(await lock.acquire(key, 100)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 200));
    expect(await lock.acquire(key, 100)).toBeTruthy();
  });

  it("two runners (two worker replicas) on one schedule: only one runs", async () => {
    const name = unique("job");
    let runs = 0;
    const job = { name, schedule: "* * * * *", run: () => new Promise<void>((r) => setTimeout(() => (runs += 1, r()), 100)) };
    const a = createCronRunner({ jobs: [job], lock: redisLock(redis), log: quiet });
    const b = createCronRunner({ jobs: [job], lock: redisLock(redis), log: quiet });
    const outcomes = await Promise.all([a.runNow(name), b.runNow(name)]);
    expect(outcomes.sort()).toEqual(["ran", "skipped:locked"]);
    expect(runs).toBe(1);
  });

  it("acquire fails fast while Redis is unreachable", async () => {
    const dead = createRedisClient("redis://127.0.0.1:1");
    await new Promise((r) => dead.once("error", r));
    const started = Date.now();
    await expect(redisLock(dead).acquire(unique("lock"), 1_000)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(500);
    dead.disconnect();
  });
});

d("createQueueConsumers", () => {
  let producer: RedisClient;
  const queues: Queue[] = [];
  beforeAll(() => {
    producer = createRedisClient(url as string, { blocking: true });
  });
  afterAll(async () => {
    for (const q of queues) {
      await q.obliterate({ force: true }).catch(() => {});
      await q.close();
    }
    producer.disconnect();
  });

  function queue(name: string) {
    const q = new Queue(name, { connection: producer });
    queues.push(q);
    return q;
  }
  const consumers = (list: QueueConsumer<any, any>[]) =>
    createQueueConsumers({ consumers: list, connection: () => createRedisClient(url as string, { blocking: true }), log: quiet });

  it("processes jobs and counts them", async () => {
    const name = unique("q");
    const seen: unknown[] = [];
    const c = consumers([{ queue: name, process: async (job) => void seen.push(job.data), concurrency: 2 }]);
    c.start();
    try {
      const q = queue(name);
      await q.add("send", { to: "a@b.c" });
      await q.add("send", { to: "d@e.f" });
      await vi.waitFor(() => expect(c.status()[0]?.completed).toBe(2), { timeout: 5_000 });
      expect(seen).toEqual(expect.arrayContaining([{ to: "a@b.c" }, { to: "d@e.f" }]));
      expect(c.status()[0]).toMatchObject({ name, concurrency: 2, running: true, failed: 0 });
    } finally {
      await c.close(5_000);
    }
    expect(c.status()[0]?.running).toBe(false);
  });

  it("a failing job is retried per its attempts and the failures are reported", async () => {
    const name = unique("q");
    let attempts = 0;
    const c = consumers([
      {
        queue: name,
        process: async () => {
          attempts += 1;
          if (attempts < 2) throw new Error("Resend 503");
        },
      },
    ]);
    c.start();
    try {
      await queue(name).add("send", {}, { attempts: 3, backoff: { type: "fixed", delay: 50 } });
      await vi.waitFor(() => expect(c.status()[0]?.completed).toBe(1), { timeout: 5_000 });
      expect(attempts).toBe(2);
      expect(c.status()[0]).toMatchObject({ failed: 1, lastError: "Resend 503" });
    } finally {
      await c.close(5_000);
    }
  });

  it("close() waits for an active job to finish", async () => {
    const name = unique("q");
    let finished = false;
    const c = consumers([{ queue: name, process: () => new Promise<void>((r) => setTimeout(() => ((finished = true), r()), 300)) }]);
    c.start();
    const q = queue(name);
    const job = await q.add("slow", {});
    await vi.waitFor(async () => expect(await job.getState()).toBe("active"), { timeout: 5_000 });
    await c.close(5_000);
    expect(finished).toBe(true);
    expect(await job.getState()).toBe("completed");
  });

  it("rateLimitDelay pauses the queue and retries the job without counting an attempt", async () => {
    const name = unique("q");
    let calls = 0;
    const started: number[] = [];
    class Throttled extends Error {}
    const c = consumers([
      {
        queue: name,
        limiter: { max: 10, duration: 1_000 },
        rateLimitDelay: (error) => (error instanceof Throttled ? 300 : null),
        process: async () => {
          started.push(Date.now());
          if (++calls === 1) throw new Throttled("429");
        },
      },
    ]);
    c.start();
    try {
      const job = await queue(name).add("send", {}, { attempts: 1 });
      await vi.waitFor(() => expect(c.status()[0]?.completed).toBe(1), { timeout: 5_000 });
      expect(calls).toBe(2); // with attempts: 1 a counted failure would have been final
      expect(started[1]! - started[0]!).toBeGreaterThanOrEqual(250);
      expect(c.status()[0]).toMatchObject({ rateLimited: 1, failed: 0 });
      expect(await job.getState()).toBe("completed");
    } finally {
      await c.close(5_000);
    }
  });

  it("other errors thrown by a consumer with rateLimitDelay fail normally", async () => {
    const name = unique("q");
    const c = consumers([
      {
        queue: name,
        limiter: { max: 10, duration: 1_000 },
        rateLimitDelay: () => null,
        process: async () => {
          throw new Error("bad template");
        },
      },
    ]);
    c.start();
    try {
      const job = await queue(name).add("send", {}, { attempts: 1 });
      await vi.waitFor(async () => expect(await job.getState()).toBe("failed"), { timeout: 5_000 });
      expect(c.status()[0]).toMatchObject({ rateLimited: 0, failed: 1, lastError: "bad template" });
    } finally {
      await c.close(5_000);
    }
  });

  it("rejects two consumers for one queue, and names BullMQ can't use", () => {
    expect(() => consumers([{ queue: "x", process: async () => {} }, { queue: "x", process: async () => {} }])).toThrow(/Duplicate/);
    expect(() => consumers([{ queue: "email:high", process: async () => {} }])).toThrow(/Invalid queue name/);
    expect(() => consumers([{ queue: "x", process: async () => {}, rateLimitDelay: () => 1 }])).toThrow(/needs a limiter/);
  });
});
