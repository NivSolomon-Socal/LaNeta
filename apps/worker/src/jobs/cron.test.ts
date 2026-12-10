import { afterEach, describe, expect, it, vi } from "vitest";
import { createCronRunner, DEFAULT_TIMEZONE, nodeCronScheduler, type CronJob, type Scheduler } from "./cron";
import { memoryLock, type JobLock } from "./lock";

const quiet = { info: () => {}, warn: () => {}, error: () => {} };

/** A scheduler the test fires by hand. */
function manualScheduler() {
  const fires = new Map<string, () => void>();
  const scheduled: { expression: string; timezone: string }[] = [];
  let stopped = 0;
  const scheduler: Scheduler = {
    schedule(expression, timezone, fire) {
      scheduled.push({ expression, timezone });
      fires.set(expression, fire);
      return { stop: () => void (stopped += 1), nextRun: () => new Date("2030-01-01T00:00:00Z") };
    },
  };
  return { scheduler, scheduled, fire: (expression: string) => fires.get(expression)?.(), stopped: () => stopped };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

const job = (over: Partial<CronJob> = {}): CronJob => ({ name: "job", schedule: "*/5 * * * *", run: async () => {}, ...over });

describe("createCronRunner", () => {
  it("schedules each job in Mexico City time by default, or in its own time zone", () => {
    const m = manualScheduler();
    const runner = createCronRunner({
      jobs: [job({ name: "a" }), job({ name: "b", schedule: "0 9 * * 1", timezone: "UTC" })],
      lock: memoryLock(),
      scheduler: m.scheduler,
      log: quiet,
    });
    runner.start();
    expect(m.scheduled).toEqual([
      { expression: "*/5 * * * *", timezone: DEFAULT_TIMEZONE },
      { expression: "0 9 * * 1", timezone: "UTC" },
    ]);
    expect(runner.status()[0]).toMatchObject({ name: "a", timezone: "America/Mexico_City", nextRunAt: "2030-01-01T00:00:00.000Z" });
  });

  it("runs the job when the schedule fires and records the run", async () => {
    const m = manualScheduler();
    const run = vi.fn(async () => {});
    const runner = createCronRunner({ jobs: [job({ run })], lock: memoryLock(), scheduler: m.scheduler, log: quiet });
    runner.start();
    m.fire("*/5 * * * *");
    await vi.waitFor(() => expect(runner.status()[0]?.lastOutcome).toBe("ran"));
    expect(run).toHaveBeenCalledTimes(1);
    expect(runner.status()[0]).toMatchObject({ runs: 1, failures: 0, running: false, lastError: null });
    expect(runner.status()[0]?.lastDurationMs).toBeGreaterThanOrEqual(0);
  });

  it("skips a run while the previous one is still going", async () => {
    const gate = deferred();
    const run = vi.fn(() => gate.promise);
    const runner = createCronRunner({ jobs: [job({ run })], lock: memoryLock(), log: quiet });
    const first = runner.runNow("job");
    await vi.waitFor(() => expect(runner.status()[0]?.running).toBe(true));
    expect(await runner.runNow("job")).toBe("skipped:running");
    gate.resolve();
    expect(await first).toBe("ran");
    expect(run).toHaveBeenCalledTimes(1);
    expect(runner.status()[0]).toMatchObject({ runs: 1, skips: 1 });
  });

  it("skips when another process holds the lock, and runs once it is free", async () => {
    const lock = memoryLock();
    const other = await lock.acquire("lock:cron:job", 60_000);
    const run = vi.fn(async () => {});
    const runner = createCronRunner({ jobs: [job({ run })], lock, log: quiet });
    expect(await runner.runNow("job")).toBe("skipped:locked");
    expect(run).not.toHaveBeenCalled();
    await lock.release("lock:cron:job", other as string);
    expect(await runner.runNow("job")).toBe("ran");
  });

  it("skips (and reports) a run when the lock store is unreachable", async () => {
    const broken: JobLock = {
      acquire: async () => {
        throw new Error("Connection is closed.");
      },
      release: async () => {},
    };
    const run = vi.fn(async () => {});
    const runner = createCronRunner({ jobs: [job({ run })], lock: broken, log: quiet });
    expect(await runner.runNow("job")).toBe("skipped:lock-error");
    expect(run).not.toHaveBeenCalled();
    expect(runner.status()[0]).toMatchObject({ running: false, lastError: "Connection is closed.", skips: 1 });
  });

  it("a failing run is recorded, releases its lock, and doesn't stop later runs", async () => {
    const lock = memoryLock();
    let calls = 0;
    const run = async () => {
      calls += 1;
      if (calls === 1) throw new Error("provider down");
    };
    const runner = createCronRunner({ jobs: [job({ run })], lock, log: quiet });
    expect(await runner.runNow("job")).toBe("failed");
    expect(runner.status()[0]).toMatchObject({ failures: 1, lastError: "provider down", running: false });
    expect(await runner.runNow("job")).toBe("ran");
    expect(runner.status()[0]).toMatchObject({ runs: 2, failures: 1, lastError: null });
  });

  it("a job's lock TTL is passed to the lock", async () => {
    const acquire = vi.fn(async () => "token");
    const runner = createCronRunner({
      jobs: [job({ lockTtlMs: 5_000 }), job({ name: "default" })],
      lock: { acquire, release: async () => {} },
      log: quiet,
    });
    await runner.runNow("job");
    await runner.runNow("default");
    expect(acquire).toHaveBeenNthCalledWith(1, "lock:cron:job", 5_000);
    expect(acquire).toHaveBeenNthCalledWith(2, "lock:cron:default", 15 * 60_000);
  });

  it("runOnStart runs the job once when the runner starts", async () => {
    const run = vi.fn(async () => {});
    const runner = createCronRunner({
      jobs: [job({ name: "on-start", run, runOnStart: true }), job({ name: "later", run: vi.fn() })],
      lock: memoryLock(),
      scheduler: manualScheduler().scheduler,
      log: quiet,
    });
    runner.start();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(runner.status().find((s) => s.name === "later")?.runs).toBe(0);
  });

  it("tells the job what started each run: start, schedule or manual", async () => {
    const m = manualScheduler();
    const triggers: string[] = [];
    const runner = createCronRunner({
      jobs: [job({ runOnStart: true, run: async ({ trigger }) => void triggers.push(trigger) })],
      lock: memoryLock(),
      scheduler: m.scheduler,
      log: quiet,
    });
    runner.start();
    await vi.waitFor(() => expect(triggers).toEqual(["start"]));
    m.fire("*/5 * * * *");
    await vi.waitFor(() => expect(triggers).toEqual(["start", "schedule"]));
    expect(await runner.runNow("job")).toBe("ran");
    expect(triggers).toEqual(["start", "schedule", "manual"]);
  });

  it("stop() unschedules, waits for a run in progress, and refuses new runs", async () => {
    const m = manualScheduler();
    const gate = deferred();
    let finished = false;
    const runner = createCronRunner({
      jobs: [job({ run: () => gate.promise.then(() => void (finished = true)) })],
      lock: memoryLock(),
      scheduler: m.scheduler,
      log: quiet,
    });
    runner.start();
    void runner.runNow("job");
    await vi.waitFor(() => expect(runner.status()[0]?.running).toBe(true));
    const stopping = runner.stop(1_000);
    setTimeout(() => gate.resolve(), 50);
    await stopping;
    expect(finished).toBe(true);
    expect(m.stopped()).toBe(1);
    expect(await runner.runNow("job")).toBe("skipped:stopping");
  });

  it("stop() gives up waiting after its timeout", async () => {
    const runner = createCronRunner({ jobs: [job({ run: () => new Promise(() => {}) })], lock: memoryLock(), log: quiet });
    void runner.runNow("job");
    const started = Date.now();
    await runner.stop(50);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("rejects duplicate names, bad expressions and unknown time zones", () => {
    const make = (jobs: CronJob[]) => () => createCronRunner({ jobs, lock: memoryLock(), log: quiet });
    expect(make([job(), job()])).toThrow(/Duplicate/);
    expect(make([job({ schedule: "every monday" })])).toThrow(/Invalid cron expression/);
    expect(make([job({ timezone: "Mars/Olympus" })])).toThrow(/Invalid time zone/);
    expect(() => createCronRunner({ jobs: [], lock: memoryLock(), log: quiet }).runNow("nope")).toThrow(/Unknown/);
  });
});

describe("nodeCronScheduler", () => {
  afterEach(() => vi.useRealTimers());

  it("computes the next run in Mexico City time (laneta-server's top events: Mon and Thu 09:00)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Monday 2026-12-07 06:00 in Mexico City (UTC-6, no DST since 2022).
    vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
    const handle = nodeCronScheduler.schedule("0 9 * * 1,4", DEFAULT_TIMEZONE, () => {});
    try {
      expect(handle.nextRun()?.toISOString()).toBe("2026-12-07T15:00:00.000Z");
    } finally {
      handle.stop();
    }
  });

  it("fires on schedule", async () => {
    let fired = 0;
    const handle = nodeCronScheduler.schedule("* * * * * *", "UTC", () => void (fired += 1));
    try {
      await vi.waitFor(() => expect(fired).toBeGreaterThan(0), { timeout: 2_500, interval: 50 });
    } finally {
      handle.stop();
    }
  });
});
