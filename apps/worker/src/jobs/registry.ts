import type { CronJob } from "./cron";
import { emailConsumer } from "./email";
import { hotGameAlertsJob } from "./hot-game-alerts";
import type { QueueConsumer } from "./queues";

/**
 * Every background job the worker runs. Each one is added by the branch that
 * ports its functionality, e.g. (laneta-server's schedule, Mexico City time):
 *
 *   { name: "tremendous-stuck-orders", schedule: "*\/30 * * * *", run: () => recoverStuckOrders() }
 *
 * Still in laneta-server: campaignScheduler, digestScheduler (suppression),
 * oddsWatchlistScheduler, tremendousStuckOrderScheduler; the comment-moderation
 * consumer. (topEventsScheduler: its AI selection moved to the sports service; its
 * alerts are hot-game-alerts.)
 * (dailyStatsSnapshot is not ported: daily stats were removed from the new system.)
 */
export function buildCronJobs(env: Record<string, string | undefined> = process.env): CronJob[] {
  const jobs: CronJob[] = [];
  // New hot games from GET /api/top-events, emailed to subscribed users. Only when API_URL
  // is set, so the worker can be deployed before the sports routes are live on the API
  // instead of failing every run; INTERNAL_API_KEY missing then fails the run loudly.
  if (env.API_URL?.trim()) jobs.push(hotGameAlertsJob({ env }));
  else console.info("[worker] API_URL is not set: hot-game-alerts is not scheduled");
  return jobs;
}

export const cronJobs: CronJob[] = buildCronJobs();

export const queueConsumers: QueueConsumer<any, any>[] = [
  // Resend emails queued by @laneta/core/email-queue (needs RESEND_API_KEY).
  emailConsumer(),
];
