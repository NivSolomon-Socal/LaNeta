import cron from "node-cron";
import type { JobLock } from "./lock";

/** laneta-server ran every scheduler in Mexico City time. */
export const DEFAULT_TIMEZONE = "America/Mexico_City";
/** Longest a run may hold its lock; a run that outlives it could overlap with another replica. */
export const DEFAULT_LOCK_TTL_MS = 15 * 60_000;

export interface CronJob {
  /** Unique; also the lock key (`lock:cron:<name>`). */
  name: string;
  /** node-cron expression (5 fields, or 6 with seconds). */
  schedule: string;
  run: (context: CronRunContext) => Promise<void>;
  timezone?: string;
  /** Run once when the worker starts, as laneta-server did for top events. */
  runOnStart?: boolean;
  lockTtlMs?: number;
}

/** What started a run: the worker starting (`runOnStart`), the schedule, or a manual `runNow`. */
export type CronTrigger = "start" | "schedule" | "manual";

export interface CronRunContext {
  trigger: CronTrigger;
}

export type RunOutcome =
  | "ran"
  | "failed"
  | "skipped:running" // the previous run in this process hasn't finished
  | "skipped:locked" // another process holds the lock
  | "skipped:lock-error" // the lock store (Redis) is unreachable
  | "skipped:stopping"; // the worker is shutting down

export interface CronJobStatus {
  kind: "cron";
  name: string;
  schedule: string;
  timezone: string;
  running: boolean;
  nextRunAt: string | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastDurationMs: number | null;
  lastOutcome: RunOutcome | null;
  lastError: string | null;
  runs: number;
  failures: number;
  skips: number;
}

/** What starts runs on time. node-cron by default; tests replace it. */
export interface Scheduler {
  schedule(expression: string, timezone: string, fire: () => void): { stop(): void; nextRun(): Date | null };
}

export const nodeCronScheduler: Scheduler = {
  schedule(expression, timezone, fire) {
    const task = cron.schedule(expression, () => fire(), { timezone });
    return {
      stop: () => void task.stop(),
      nextRun: () => task.getNextRun(),
    };
  },
};

export interface CronRunnerOptions {
  jobs: CronJob[];
  lock: JobLock;
  scheduler?: Scheduler;
  log?: Pick<Console, "info" | "warn" | "error">;
}

export function createCronRunner(options: CronRunnerOptions) {
  const { lock, scheduler = nodeCronScheduler, log = console } = options;
  validate(options.jobs);

  interface State {
    job: CronJob;
    status: CronJobStatus;
    handle?: ReturnType<Scheduler["schedule"]>;
  }
  const states = new Map<string, State>(
    options.jobs.map((job) => [
      job.name,
      {
        job,
        status: {
          kind: "cron",
          name: job.name,
          schedule: job.schedule,
          timezone: job.timezone ?? DEFAULT_TIMEZONE,
          running: false,
          nextRunAt: null,
          lastStartedAt: null,
          lastFinishedAt: null,
          lastDurationMs: null,
          lastOutcome: null,
          lastError: null,
          runs: 0,
          failures: 0,
          skips: 0,
        },
      },
    ]),
  );
  const inflight = new Set<Promise<RunOutcome>>();
  let stopping = false;

  function skip(state: State, outcome: RunOutcome, error?: unknown): RunOutcome {
    state.status.skips += 1;
    state.status.lastOutcome = outcome;
    if (error !== undefined) state.status.lastError = message(error);
    const log_ = outcome === "skipped:lock-error" ? log.warn : log.info;
    log_(`[cron] ${state.job.name}: ${outcome}${error !== undefined ? ` (${message(error)})` : ""}`);
    return outcome;
  }

  async function execute(state: State, trigger: CronTrigger): Promise<RunOutcome> {
    const { job, status } = state;
    if (stopping) return skip(state, "skipped:stopping");
    if (status.running) return skip(state, "skipped:running");
    // Mark running before the lock round-trip so a second tick can't slip in meanwhile.
    status.running = true;

    const key = `lock:cron:${job.name}`;
    let token: string | null;
    try {
      token = await lock.acquire(key, job.lockTtlMs ?? DEFAULT_LOCK_TTL_MS);
    } catch (error) {
      status.running = false;
      return skip(state, "skipped:lock-error", error);
    }
    if (!token) {
      status.running = false;
      return skip(state, "skipped:locked");
    }

    const started = Date.now();
    status.lastStartedAt = new Date(started).toISOString();
    status.runs += 1;
    log.info(`[cron] ${job.name}: started`);
    let outcome: RunOutcome;
    try {
      await job.run({ trigger });
      outcome = "ran";
      status.lastError = null;
      log.info(`[cron] ${job.name}: done in ${Date.now() - started} ms`);
    } catch (error) {
      outcome = "failed";
      status.failures += 1;
      status.lastError = message(error);
      log.error(`[cron] ${job.name}: failed after ${Date.now() - started} ms: ${message(error)}`);
    }
    status.lastFinishedAt = new Date().toISOString();
    status.lastDurationMs = Date.now() - started;
    status.lastOutcome = outcome;
    try {
      await lock.release(key, token);
    } catch (error) {
      // The lease expires on its own; the next run just waits for it.
      log.warn(`[cron] ${job.name}: could not release lock: ${message(error)}`);
    }
    status.running = false;
    return outcome;
  }

  /** Runs a job now, with the same guards as a scheduled run. Never throws. */
  function runNow(name: string, trigger: CronTrigger = "manual"): Promise<RunOutcome> {
    const state = states.get(name);
    if (!state) throw new Error(`Unknown cron job: ${name}`);
    const run = execute(state, trigger);
    inflight.add(run);
    void run.finally(() => inflight.delete(run));
    return run;
  }

  function start(): void {
    stopping = false;
    for (const state of states.values()) {
      if (state.handle) continue;
      state.handle = scheduler.schedule(state.job.schedule, state.status.timezone, () => void runNow(state.job.name, "schedule"));
      log.info(`[cron] ${state.job.name}: scheduled "${state.job.schedule}" (${state.status.timezone})`);
      if (state.job.runOnStart) void runNow(state.job.name, "start");
    }
  }

  /** Stops scheduling, then waits (up to `timeoutMs`) for runs in progress to finish. */
  async function stop(timeoutMs = 25_000): Promise<void> {
    stopping = true;
    for (const state of states.values()) {
      state.handle?.stop();
      state.handle = undefined;
    }
    if (inflight.size === 0) return;
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    const result = await Promise.race([Promise.allSettled([...inflight]), timedOut]);
    clearTimeout(timer);
    if (result === "timeout") log.warn(`[cron] ${inflight.size} run(s) still going after ${timeoutMs} ms; stopping anyway`);
  }

  function status(): CronJobStatus[] {
    return [...states.values()].map(({ status, handle }) => ({
      ...status,
      nextRunAt: handle?.nextRun()?.toISOString() ?? null,
    }));
  }

  return { start, stop, runNow, status };
}

function validate(jobs: CronJob[]): void {
  const seen = new Set<string>();
  for (const job of jobs) {
    if (seen.has(job.name)) throw new Error(`Duplicate cron job name: ${job.name}`);
    seen.add(job.name);
    if (!cron.validate(job.schedule)) throw new Error(`Invalid cron expression for ${job.name}: "${job.schedule}"`);
    const timezone = job.timezone ?? DEFAULT_TIMEZONE;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    } catch {
      throw new Error(`Invalid time zone for ${job.name}: "${timezone}"`);
    }
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
