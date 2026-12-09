import type { CronJob } from "./cron";
import type { QueueConsumer } from "./queues";

/**
 * Every background job the worker runs. Each one is added by the branch that
 * ports its functionality, e.g. (laneta-server's schedule, Mexico City time):
 *
 *   { name: "tremendous-stuck-orders", schedule: "*\/30 * * * *", run: () => recoverStuckOrders() }
 *   { queue: "email", process: processEmailJob, concurrency: 2, limiter: { max: 4, duration: 1_000 } }
 *
 * Still in laneta-server: campaignScheduler, digestScheduler (suppression),
 * oddsWatchlistScheduler, topEventsScheduler (runs on start too),
 * tremendousStuckOrderScheduler; the email and comment-moderation consumers.
 * (dailyStatsSnapshot is not ported: daily stats were removed from the new system.)
 */
export const cronJobs: CronJob[] = [];

export const queueConsumers: QueueConsumer<any, any>[] = [];
