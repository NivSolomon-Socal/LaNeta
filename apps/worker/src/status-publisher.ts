import {
  publishWorkerStatus,
  WORKER_STATUS_INTERVAL_MS,
  WORKER_STATUS_KEY,
  WORKER_STATUS_TTL_MS,
  type WorkerCronStatus,
  type WorkerQueueStatus,
} from "@laneta/core/admin-ops";
import type { RedisClient } from "@laneta/redis";

/**
 * Publishes the worker's job status to Redis for the admin API (GET /admin/system/health,
 * /admin/watchlist/stats, /admin/hot-games): laneta-server's admin routes read their
 * schedulers in-process, the API can't. Every `intervalMs`, and on demand (`publishNow`,
 * e.g. right after a manual run starts). The key expires after `ttlMs`, so a worker that
 * died shows as unavailable; `stop` deletes it at once on a clean shutdown.
 * A Redis error is logged and the next tick tries again: it never stops the worker.
 */
export interface StatusPublisherOptions {
  redis: RedisClient;
  collect: () => { cron: WorkerCronStatus[]; queues: WorkerQueueStatus[] };
  intervalMs?: number;
  ttlMs?: number;
  statusKey?: string;
  now?: () => Date;
  log?: Pick<Console, "warn">;
}

export function createStatusPublisher(options: StatusPublisherOptions) {
  const { redis, collect, intervalMs = WORKER_STATUS_INTERVAL_MS, ttlMs = WORKER_STATUS_TTL_MS, now = () => new Date(), log = console } = options;
  const statusKey = options.statusKey ?? WORKER_STATUS_KEY;
  let timer: NodeJS.Timeout | undefined;
  let failing = false;

  async function publishNow(): Promise<void> {
    try {
      const { cron, queues } = collect();
      await publishWorkerStatus(redis, { publishedAt: now().toISOString(), cron, queues }, { ttlMs, statusKey });
      if (failing) log.warn("[worker-status] publishing again");
      failing = false;
    } catch (error) {
      // Log once per outage, not every 15 s.
      if (!failing) log.warn(`[worker-status] could not publish the job status: ${error instanceof Error ? error.message : String(error)}`);
      failing = true;
    }
  }

  function start(): void {
    if (timer) return;
    void publishNow();
    timer = setInterval(() => void publishNow(), intervalMs);
    timer.unref();
  }

  async function stop(): Promise<void> {
    if (timer) clearInterval(timer);
    timer = undefined;
    try {
      await redis.del(statusKey);
    } catch {
      // It expires on its own.
    }
  }

  return { start, stop, publishNow };
}
