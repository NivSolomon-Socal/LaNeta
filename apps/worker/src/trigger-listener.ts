import { WORKER_RUN_CHANNEL } from "@laneta/core/admin-ops";
import type { RedisClient } from "@laneta/redis";
import type { CronTrigger, RunOutcome } from "./jobs";

/**
 * Runs a cron job when the admin API asks for it (`requestCronRun` in
 * @laneta/core/admin-ops; POST /api/admin/hot-games/trigger, laneta-server's
 * `topEventsScheduler.triggerNow()`). Only the jobs in `manualJobs` can be started this
 * way, and only if this worker runs them. The run goes through the cron runner, so its
 * guards still apply (already running here, or locked by another replica: skipped).
 *
 * `subscriber` must be a connection of its own: a Redis connection in subscribe mode can't
 * run other commands. `onChange` is called when a run starts and when it ends, so the
 * published status shows it without waiting for the next tick.
 */
export interface TriggerListenerOptions {
  subscriber: RedisClient;
  runNow: (name: string, trigger: CronTrigger) => Promise<RunOutcome>;
  /** The jobs this worker runs and that may be started by hand. */
  manualJobs: ReadonlySet<string>;
  onChange?: () => unknown;
  channel?: string;
  log?: Pick<Console, "info" | "warn">;
}

/** The jobs an admin may start by hand (laneta-server: only the top-events scheduler). */
export const MANUAL_JOBS: ReadonlySet<string> = new Set(["hot-game-alerts"]);

export async function startTriggerListener(options: TriggerListenerOptions) {
  const { subscriber, runNow, manualJobs, onChange, log = console } = options;
  const channel = options.channel ?? WORKER_RUN_CHANNEL;
  const runs = new Set<Promise<unknown>>();

  const notify = () => {
    try {
      void Promise.resolve(onChange?.()).catch(() => {});
    } catch {
      // A status hiccup must not stop the run.
    }
  };

  const onMessage = (from: string, message: string) => {
    if (from !== channel) return;
    let job: unknown;
    try {
      job = (JSON.parse(message) as { job?: unknown }).job;
    } catch {
      log.warn("[trigger] ignored a malformed run request");
      return;
    }
    if (typeof job !== "string" || !manualJobs.has(job)) {
      log.warn(`[trigger] ignored a run request for ${typeof job === "string" ? `"${job}"` : "no job"}: not a job this worker runs by hand`);
      return;
    }
    log.info(`[trigger] ${job}: run requested by the admin API`);
    let started: Promise<RunOutcome>;
    try {
      started = runNow(job, "manual");
    } catch (error) {
      log.warn(`[trigger] ${job}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    const run = started
      .then((outcome) => log.info(`[trigger] ${job}: ${outcome}`))
      .catch((error: unknown) => log.warn(`[trigger] ${job}: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        runs.delete(run);
        notify();
      });
    runs.add(run);
    // The runner marks the job running before its first await: publish that now.
    notify();
  };

  subscriber.on("message", onMessage);
  await subscriber.subscribe(channel);

  return {
    async close(): Promise<void> {
      subscriber.off("message", onMessage);
      try {
        await subscriber.unsubscribe(channel);
      } catch {
        // The connection is closed right after anyway.
      }
    },
  };
}
