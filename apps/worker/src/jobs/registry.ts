import type { CronJob } from "./cron";
import { emailConsumer } from "./email";
import { hotGameAlertsJob } from "./hot-game-alerts";
import { moderationConsumer } from "./moderation";
import { oddsWatchlistJob } from "./odds-watchlist";
import { runStuckOrderSweep } from "@laneta/core/tremendous";
import type { QueueConsumer } from "./queues";
import { tremendousStuckOrdersJob } from "./tremendous-stuck-orders";

/**
 * Every background job the worker runs. Each one is added by the branch that
 * ports its functionality, e.g. (laneta-server's schedule, Mexico City time):
 *
 *   { name: "tremendous-stuck-orders", schedule: "*\/30 * * * *", run: () => recoverStuckOrders() }
 *
 * Still in laneta-server: campaignScheduler, digestScheduler (suppression). (topEventsScheduler:
 * its AI selection moved to the sports service; its alerts are hot-game-alerts.
 * oddsWatchlistScheduler is odds-watchlist.)
 * (dailyStatsSnapshot is not ported: daily stats were removed from the new system.)
 */
export function buildCronJobs(env: Record<string, string | undefined> = process.env): CronJob[] {
  const jobs: CronJob[] = [];
  // Both read the sports data from our own API (GET /api/top-events, GET /api/sports/event/:id/odds):
  // hot-game-alerts emails new hot games, odds-watchlist tells users when a watched price moves.
  // Only when API_URL is set, so the worker can be deployed before the sports routes are live on
  // the API instead of failing every run; INTERNAL_API_KEY missing then fails the run loudly.
  if (env.API_URL?.trim()) jobs.push(hotGameAlertsJob({ env }), oddsWatchlistJob({ env }));
  else console.info("[worker] API_URL is not set: hot-game-alerts and odds-watchlist are not scheduled");
  // Every 30 minutes: re-syncs Tremendous orders that missed a webhook. Always scheduled; each
  // run does nothing while TREMENDOUS_ENABLED isn't "true" (runStuckOrderSweep returns null).
  jobs.push(tremendousStuckOrdersJob({ sweep: () => runStuckOrderSweep() }));
  return jobs;
}

export const cronJobs: CronJob[] = buildCronJobs();

export const queueConsumers: QueueConsumer<any, any>[] = [
  // Resend emails queued by @laneta/core/email-queue (needs RESEND_API_KEY).
  emailConsumer(),
  // AI check of new comments, queued by @laneta/core/comments (needs OPENAI_API_KEY; without it jobs are skipped).
  moderationConsumer(),
];
