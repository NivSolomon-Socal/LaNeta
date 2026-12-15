import { EventEmitter } from "node:events";
import { parseWorkerStatus, WORKER_RUN_CHANNEL, WORKER_STATUS_KEY } from "@laneta/core/admin-ops";
import type { RedisClient } from "@laneta/redis";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCronRunner, memoryLock, type CronJob, type Scheduler } from "./jobs";
import { createStatusPublisher } from "./status-publisher";
import { MANUAL_JOBS, startTriggerListener } from "./trigger-listener";

// The worker's side of @laneta/core/admin-ops worker-status: the job status it publishes
// and the manual runs it starts. The Redis round trip itself is covered in core
// (worker-status.test.ts); here Redis is a fake.

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const manualScheduler: Scheduler = { schedule: () => ({ stop: () => {}, nextRun: () => null }) };

function fakeRedis(options: { failSet?: boolean } = {}) {
  const store = new Map<string, { value: string; px: number }>();
  const redis = {
    set: vi.fn(async (key: string, value: string, _px: "PX", ms: number) => {
      if (options.failSet) throw new Error("Connection is closed.");
      store.set(key, { value, px: ms });
      return "OK";
    }),
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
  };
  return { redis: redis as unknown as RedisClient, store, calls: redis };
}

class FakeSubscriber extends EventEmitter {
  channels = new Set<string>();
  async subscribe(channel: string) {
    this.channels.add(channel);
    return 1;
  }
  async unsubscribe(channel: string) {
    this.channels.delete(channel);
    return 0;
  }
  deliver(channel: string, message: string) {
    if (this.channels.has(channel)) this.emit("message", channel, message);
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createStatusPublisher", () => {
  it("writes the cron and queue status with an expiry, again every interval, and deletes it on stop", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    const job: CronJob = { name: "odds-watchlist", schedule: "*/30 * * * *", run: async () => {} };
    const cron = createCronRunner({ jobs: [job], lock: memoryLock(), scheduler: manualScheduler, log: quiet });
    const { redis, store, calls } = fakeRedis();
    const publisher = createStatusPublisher({ redis, collect: () => ({ cron: cron.status(), queues: [] }), intervalMs: 1_000, ttlMs: 5_000 });

    publisher.start();
    await vi.waitFor(() => expect(store.has(WORKER_STATUS_KEY)).toBe(true));
    const first = parseWorkerStatus(store.get(WORKER_STATUS_KEY)!.value)!;
    expect(store.get(WORKER_STATUS_KEY)!.px).toBe(5_000);
    expect(first).toMatchObject({ publishedAt: "2026-12-15T12:00:00.000Z", queues: [] });
    expect(first.cron).toEqual([expect.objectContaining({ kind: "cron", name: "odds-watchlist", running: false, runs: 0 })]);

    await cron.runNow("odds-watchlist");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls.set).toHaveBeenCalledTimes(2);
    expect(parseWorkerStatus(store.get(WORKER_STATUS_KEY)!.value)!.cron[0]).toMatchObject({ runs: 1, lastOutcome: "ran" });

    await publisher.stop();
    expect(store.has(WORKER_STATUS_KEY)).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls.set).toHaveBeenCalledTimes(2); // stopped
  });

  it("a Redis error is logged once per outage and never thrown", async () => {
    const { redis } = fakeRedis({ failSet: true });
    const log = { warn: vi.fn() };
    const publisher = createStatusPublisher({ redis, collect: () => ({ cron: [], queues: [] }), log });
    await publisher.publishNow();
    await publisher.publishNow();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![0]).toContain("Connection is closed.");
  });
});

describe("startTriggerListener", () => {
  const setup = async (manualJobs: ReadonlySet<string> = MANUAL_JOBS) => {
    let release!: () => void;
    const job: CronJob = {
      name: "hot-game-alerts",
      schedule: "0 9 * * 1,4",
      run: vi.fn(async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }),
    };
    const cron = createCronRunner({ jobs: [job], lock: memoryLock(), scheduler: manualScheduler, log: quiet });
    const subscriber = new FakeSubscriber();
    const onChange = vi.fn();
    const listener = await startTriggerListener({
      subscriber: subscriber as unknown as RedisClient,
      runNow: cron.runNow,
      manualJobs,
      onChange,
      log: quiet,
    });
    return { job, cron, subscriber, onChange, listener, release: () => release() };
  };
  const request = (job: unknown) => JSON.stringify({ job, requestedAt: "2026-12-15T12:00:00.000Z" });

  it("only hot-game-alerts can be started by hand (laneta-server's triggerNow)", () => {
    expect([...MANUAL_JOBS]).toEqual(["hot-game-alerts"]);
  });

  it("a request runs the job as a manual run; the status is published when it starts and when it ends", async () => {
    const { job, cron, subscriber, onChange, release } = await setup();
    expect(subscriber.channels.has(WORKER_RUN_CHANNEL)).toBe(true);

    subscriber.deliver(WORKER_RUN_CHANNEL, request("hot-game-alerts"));
    await vi.waitFor(() => expect(job.run).toHaveBeenCalledWith({ trigger: "manual" }));
    expect(cron.status()[0]!.running).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);

    release();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(cron.status()[0]).toMatchObject({ running: false, runs: 1, lastOutcome: "ran" });
  });

  it("a second request while it runs is skipped by the runner, not run twice", async () => {
    const { job, cron, subscriber, release } = await setup();
    subscriber.deliver(WORKER_RUN_CHANNEL, request("hot-game-alerts"));
    await vi.waitFor(() => expect(job.run).toHaveBeenCalledTimes(1));
    subscriber.deliver(WORKER_RUN_CHANNEL, request("hot-game-alerts"));
    await vi.waitFor(() => expect(cron.status()[0]!.skips).toBe(1));
    release();
    await vi.waitFor(() => expect(cron.status()[0]!.running).toBe(false));
    expect(job.run).toHaveBeenCalledTimes(1);
  });

  it("ignores other jobs, jobs this worker doesn't run, malformed messages and other channels", async () => {
    const { job, subscriber, onChange } = await setup(new Set());
    subscriber.deliver(WORKER_RUN_CHANNEL, request("hot-game-alerts")); // not in manualJobs (e.g. no API_URL)
    const other = await setup();
    for (const message of [request("digest"), request(42), "{", "null"]) other.subscriber.deliver(WORKER_RUN_CHANNEL, message);
    other.subscriber.emit("message", "some:other:channel", request("hot-game-alerts"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(job.run).not.toHaveBeenCalled();
    expect(other.job.run).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(other.onChange).not.toHaveBeenCalled();
  });

  it("close stops listening", async () => {
    const { job, subscriber, listener } = await setup();
    await listener.close();
    expect(subscriber.channels.has(WORKER_RUN_CHANNEL)).toBe(false);
    subscriber.emit("message", WORKER_RUN_CHANNEL, request("hot-game-alerts"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(job.run).not.toHaveBeenCalled();
  });
});
