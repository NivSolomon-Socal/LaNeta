import { randomUUID } from "node:crypto";
import { createRedisClient, type RedisClient } from "@laneta/redis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schedulerHealth } from "./service";
import {
  legacySchedulerStatus,
  parseWorkerStatus,
  publishWorkerStatus,
  readWorkerStatus,
  requestCronRun,
  type WorkerCronStatus,
  type WorkerQueueStatus,
  type WorkerStatusSnapshot,
} from "./worker-status";

const cron = (over: Partial<WorkerCronStatus> = {}): WorkerCronStatus => ({
  kind: "cron",
  name: "hot-game-alerts",
  schedule: "0 9 * * 1,4",
  timezone: "America/Mexico_City",
  running: false,
  nextRunAt: "2026-12-17T15:00:00.000Z",
  lastStartedAt: null,
  lastFinishedAt: null,
  lastDurationMs: null,
  lastOutcome: null,
  lastError: null,
  runs: 0,
  failures: 0,
  skips: 0,
  ...over,
});
const emailQueue: WorkerQueueStatus = {
  kind: "queue",
  name: "email",
  concurrency: 2,
  running: true,
  completed: 3,
  failed: 0,
  rateLimited: 0,
  lastCompletedAt: null,
  lastFailedAt: null,
  lastError: null,
};
const snapshot = (jobs: WorkerCronStatus[]): WorkerStatusSnapshot => ({
  publishedAt: "2026-12-15T12:00:00.000Z",
  cron: jobs,
  queues: [emailQueue],
});

describe("parseWorkerStatus", () => {
  it("reads a snapshot back and drops malformed entries", () => {
    const raw = JSON.stringify({ ...snapshot([cron()]), cron: [cron(), { kind: "cron" }, "x"], queues: [emailQueue, { kind: "queue", name: 1 }] });
    expect(parseWorkerStatus(raw)).toEqual({ publishedAt: "2026-12-15T12:00:00.000Z", cron: [cron()], queues: [emailQueue] });
  });

  it("null for nothing, bad JSON or the wrong shape", () => {
    for (const raw of [null, "", "{", "[]", JSON.stringify({ cron: [] }), JSON.stringify({ publishedAt: "x", cron: {} })]) {
      expect(parseWorkerStatus(raw)).toBeNull();
    }
  });
});

describe("legacySchedulerStatus (laneta-server's getStatus() shape)", () => {
  it("no worker status: inactive, says so", () => {
    expect(legacySchedulerStatus(null, "hot-game-alerts")).toEqual({
      isActive: false,
      isRunning: false,
      lastExecution: null,
      schedule: "Worker status not available",
      timezone: null,
      nextRunAt: null,
      lastOutcome: null,
    });
  });

  it("a job the worker doesn't run: inactive", () => {
    expect(legacySchedulerStatus(snapshot([cron({ name: "digest" })]), "hot-game-alerts")).toMatchObject({
      isActive: false,
      schedule: "Not scheduled on the worker",
    });
  });

  it("a scheduled job that hasn't run yet", () => {
    expect(legacySchedulerStatus(snapshot([cron()]), "hot-game-alerts")).toEqual({
      isActive: true,
      isRunning: false,
      lastExecution: null,
      schedule: "0 9 * * 1,4 (America/Mexico_City)",
      timezone: "America/Mexico_City",
      nextRunAt: "2026-12-17T15:00:00.000Z",
      lastOutcome: null,
    });
  });

  it("the last finished run, successful or not", () => {
    const ok = cron({ lastStartedAt: "2026-12-15T09:00:00.000Z", lastFinishedAt: "2026-12-15T09:00:02.500Z", lastDurationMs: 2500, lastOutcome: "ran", runs: 1 });
    expect(legacySchedulerStatus(snapshot([ok]), "hot-game-alerts").lastExecution).toEqual({
      timestamp: "2026-12-15T09:00:00.000Z",
      duration: "2.50s",
      success: true,
    });
    const failed = cron({ ...ok, lastOutcome: "failed", lastError: "API_URL is not set" });
    expect(legacySchedulerStatus(snapshot([failed]), "hot-game-alerts").lastExecution).toEqual({
      timestamp: "2026-12-15T09:00:00.000Z",
      duration: "2.50s",
      success: false,
      error: "API_URL is not set",
    });
  });

  it("while a run is going: isRunning, and no finished run to show for it", () => {
    const running = cron({ running: true, lastStartedAt: "2026-12-15T09:00:00.000Z", lastFinishedAt: "2026-12-11T09:00:01.000Z", lastDurationMs: 1000 });
    expect(legacySchedulerStatus(snapshot([running]), "hot-game-alerts")).toMatchObject({ isRunning: true, lastExecution: null });
  });
});

describe("schedulerHealth (GET /admin/system/health `scheduler`)", () => {
  it("without a worker status: unavailable, and the fields the admin app reads", () => {
    expect(schedulerHealth(null)).toMatchObject({
      available: false,
      status: "unknown",
      topEvents: { isActive: false, isRunning: false, schedule: "Worker status not available" },
      digest: { isActive: false, timezone: "America/Mexico_City" },
    });
  });

  it("with one: topEvents is hot-game-alerts, digest is the suppression job, plus every job and queue", () => {
    const jobs = [cron(), cron({ name: "digest", schedule: "0 9 * * 1" }), cron({ name: "odds-watchlist", schedule: "*/30 * * * *" })];
    const health = schedulerHealth(snapshot(jobs));
    expect(health).toMatchObject({
      available: true,
      publishedAt: "2026-12-15T12:00:00.000Z",
      topEvents: { isActive: true, schedule: "0 9 * * 1,4 (America/Mexico_City)" },
      digest: { isActive: true, schedule: "0 9 * * 1 (America/Mexico_City)", timezone: "America/Mexico_City" },
      jobs,
      queues: [emailQueue],
    });
  });
});

describe("readWorkerStatus / requestCronRun without Redis", () => {
  it("no client: no status, and a run request is unavailable", async () => {
    expect(await readWorkerStatus(null)).toBeNull();
    expect(await requestCronRun("hot-game-alerts", null)).toBe("unavailable");
  });
});

/** Against a real Redis: set TEST_REDIS_URL (e.g. redis://127.0.0.1:6379/15). Without it the suite is skipped. */
const url = process.env.TEST_REDIS_URL;
const d = url ? describe : describe.skip;

d("worker status over Redis", () => {
  let redis: RedisClient;
  let subscriber: RedisClient;
  const names = { statusKey: `test:worker:status:${randomUUID()}`, runChannel: `test:worker:run:${randomUUID()}` };
  beforeAll(() => {
    redis = createRedisClient(url as string);
    subscriber = createRedisClient(url as string, { blocking: true });
  });
  afterAll(async () => {
    await redis.del(names.statusKey);
    redis.disconnect();
    subscriber.disconnect();
  });

  it("a published snapshot reads back, and expires", async () => {
    await publishWorkerStatus(redis, snapshot([cron()]), { ...names, ttlMs: 200 });
    expect(await readWorkerStatus(redis, names)).toEqual(snapshot([cron()]));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await readWorkerStatus(redis, names)).toBeNull();
  });

  it("requestCronRun: unavailable without a status or for a job the worker doesn't run; already_running; started reaches the listener", async () => {
    expect(await requestCronRun("hot-game-alerts", redis, names)).toBe("unavailable");

    await publishWorkerStatus(redis, snapshot([cron({ name: "digest" })]), names);
    expect(await requestCronRun("hot-game-alerts", redis, names)).toBe("unavailable");

    await publishWorkerStatus(redis, snapshot([cron({ running: true })]), names);
    expect(await requestCronRun("hot-game-alerts", redis, names)).toBe("already_running");

    await publishWorkerStatus(redis, snapshot([cron()]), names);
    expect(await requestCronRun("hot-game-alerts", redis, names)).toBe("unavailable"); // nobody listening

    const received: string[] = [];
    subscriber.on("message", (channel: string, message: string) => {
      if (channel === names.runChannel) received.push(message);
    });
    await subscriber.subscribe(names.runChannel);
    expect(await requestCronRun("hot-game-alerts", redis, names)).toBe("started");
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(JSON.parse(received[0]!)).toMatchObject({ job: "hot-game-alerts" });
  });
});

