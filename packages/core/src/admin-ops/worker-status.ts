import { getSharedRedisClient, type RedisClient } from "@laneta/redis";

// What the admin API knows about apps/worker. laneta-server ran its schedulers in the API
// process, so the admin routes read `scheduler.getStatus()` and called `triggerNow()`
// directly. Now the cron jobs run in the worker, so:
// - the worker writes its job status to Redis (`worker:status`) every 15 s, with a 60 s
//   expiry: a worker that is down shows as unavailable instead of as stale data;
// - the API asks for a manual run on a Redis channel (`worker:cron:run`) that the worker
//   listens on. The cron runner's own guards (one run per process, the Redis lock across
//   replicas) still apply to a manual run.

export const WORKER_STATUS_KEY = "worker:status";
export const WORKER_STATUS_INTERVAL_MS = 15_000;
export const WORKER_STATUS_TTL_MS = 60_000;
export const WORKER_RUN_CHANNEL = "worker:cron:run";

/** One cron job, as apps/worker's cron runner reports it (`CronJobStatus`). */
export interface WorkerCronStatus {
  kind: "cron";
  name: string;
  schedule: string;
  timezone: string;
  running: boolean;
  nextRunAt: string | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastDurationMs: number | null;
  lastOutcome: string | null;
  lastError: string | null;
  runs: number;
  failures: number;
  skips: number;
}

/** One queue consumer, as apps/worker's queue runner reports it (`QueueConsumerStatus`). */
export interface WorkerQueueStatus {
  kind: "queue";
  name: string;
  concurrency: number;
  running: boolean;
  completed: number;
  failed: number;
  rateLimited: number;
  lastCompletedAt: string | null;
  lastFailedAt: string | null;
  lastError: string | null;
}

export interface WorkerStatusSnapshot {
  publishedAt: string;
  cron: WorkerCronStatus[];
  queues: WorkerQueueStatus[];
}

/** Where the status and run requests go; tests pass their own names. */
export interface WorkerChannelNames {
  statusKey?: string;
  runChannel?: string;
}

export interface WorkerRunRequest {
  job: string;
  requestedAt: string;
}

/** Writes the snapshot; it expires after `ttlMs` unless written again. */
export async function publishWorkerStatus(
  redis: RedisClient,
  snapshot: WorkerStatusSnapshot,
  options: { ttlMs?: number } & WorkerChannelNames = {},
): Promise<void> {
  await redis.set(options.statusKey ?? WORKER_STATUS_KEY, JSON.stringify(snapshot), "PX", options.ttlMs ?? WORKER_STATUS_TTL_MS);
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isCron = (value: unknown): value is WorkerCronStatus =>
  isObject(value) && value.kind === "cron" && typeof value.name === "string" && typeof value.schedule === "string" && typeof value.running === "boolean";
const isQueue = (value: unknown): value is WorkerQueueStatus =>
  isObject(value) && value.kind === "queue" && typeof value.name === "string" && typeof value.running === "boolean";

/** Reads a snapshot written by `publishWorkerStatus`; anything malformed is null. */
export function parseWorkerStatus(raw: string | null): WorkerStatusSnapshot | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isObject(parsed) || typeof parsed.publishedAt !== "string" || !Array.isArray(parsed.cron)) return null;
    return {
      publishedAt: parsed.publishedAt,
      cron: parsed.cron.filter(isCron),
      queues: Array.isArray(parsed.queues) ? parsed.queues.filter(isQueue) : [],
    };
  } catch {
    return null;
  }
}

/**
 * The worker's latest snapshot, or null: no REDIS_URL, Redis down, no worker
 * running (the key expired), or a malformed value. Never throws.
 */
export async function readWorkerStatus(
  redis: RedisClient | null = getSharedRedisClient(),
  names: WorkerChannelNames = {},
): Promise<WorkerStatusSnapshot | null> {
  if (!redis) return null;
  try {
    return parseWorkerStatus(await redis.get(names.statusKey ?? WORKER_STATUS_KEY));
  } catch (error) {
    console.warn("[worker-status] could not read the worker status:", error instanceof Error ? error.message : String(error));
    return null;
  }
}

export type CronRunRequestOutcome = "started" | "already_running" | "unavailable";

/**
 * Asks the worker to run a cron job now:
 * - "unavailable": no worker status (no worker, or no Redis), the worker doesn't run that
 *   job (e.g. hot-game-alerts without API_URL), or nobody is listening on the channel;
 * - "already_running": the worker's latest status says a run is going;
 * - "started": the request reached a worker. It runs with the same guards as a scheduled
 *   run, so a run that started meanwhile on another replica still wins.
 */
export async function requestCronRun(
  job: string,
  redis: RedisClient | null = getSharedRedisClient(),
  names: WorkerChannelNames = {},
): Promise<CronRunRequestOutcome> {
  if (!redis) return "unavailable";
  const status = await readWorkerStatus(redis, names);
  const current = status?.cron.find((entry) => entry.name === job);
  if (!current) return "unavailable";
  if (current.running) return "already_running";
  const request: WorkerRunRequest = { job, requestedAt: new Date().toISOString() };
  const listeners = await redis.publish(names.runChannel ?? WORKER_RUN_CHANNEL, JSON.stringify(request));
  return listeners > 0 ? "started" : "unavailable";
}

/** laneta-server's `lastExecution` (topEventsScheduler / oddsWatchlistScheduler getStatus()). */
export interface LegacyLastExecution {
  timestamp: string;
  duration: string | null;
  success: boolean;
  error?: string;
}

/** laneta-server's `getStatus()` shape, which the admin app reads; plus the new runner's details. */
export interface LegacySchedulerStatus {
  isActive: boolean;
  isRunning: boolean;
  lastExecution: LegacyLastExecution | null;
  schedule: string;
  timezone: string | null;
  nextRunAt: string | null;
  lastOutcome: string | null;
}

/**
 * One job's status in laneta-server's shape. A job the worker doesn't run (or no worker
 * at all) is inactive, with `schedule` saying why.
 */
export function legacySchedulerStatus(snapshot: WorkerStatusSnapshot | null, job: string): LegacySchedulerStatus {
  const status = snapshot?.cron.find((entry) => entry.name === job);
  if (!status) {
    return {
      isActive: false,
      isRunning: false,
      lastExecution: null,
      schedule: snapshot ? "Not scheduled on the worker" : "Worker status not available",
      timezone: null,
      nextRunAt: null,
      lastOutcome: null,
    };
  }
  // Only a run that actually ran counts as an execution; skips (locked, already running) don't.
  const ran = status.lastStartedAt !== null;
  const finished = ran && status.lastFinishedAt !== null && status.lastFinishedAt >= status.lastStartedAt!;
  return {
    isActive: true,
    isRunning: status.running,
    lastExecution: finished
      ? {
          timestamp: status.lastStartedAt!,
          duration: status.lastDurationMs === null ? null : `${(status.lastDurationMs / 1000).toFixed(2)}s`,
          success: status.lastError === null,
          ...(status.lastError !== null && { error: status.lastError }),
        }
      : null,
    schedule: `${status.schedule} (${status.timezone})`,
    timezone: status.timezone,
    nextRunAt: status.nextRunAt,
    lastOutcome: status.lastOutcome,
  };
}
