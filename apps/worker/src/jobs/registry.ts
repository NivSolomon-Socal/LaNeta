import type { CronJob } from "./cron";
import { emailConsumer } from "./email";
import type { QueueConsumer } from "./queues";

/**
 * Every background job the worker runs. Each one is added by the branch that
 * ports its functionality, e.g. (laneta-server's schedule, Mexico City time):
 *
 *   { name: "tremendous-stuck-orders", schedule: "*\/30 * * * *", run: () => recoverStuckOrders() }
 *
 * Still in laneta-server: campaignScheduler, digestScheduler (suppression),
 * oddsWatchlistScheduler, topEventsScheduler (runs on start too),
 * tremendousStuckOrderScheduler; the comment-moderation consumer.
 * (dailyStatsSnapshot is not ported: daily stats were removed from the new system.)
 */
export const cronJobs: CronJob[] = [];

export const queueConsumers: QueueConsumer<any, any>[] = [
  // Resend emails queued by @laneta/core/email-queue (needs RESEND_API_KEY).
  emailConsumer(),
];
