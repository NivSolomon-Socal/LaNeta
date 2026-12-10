import type { CronJob } from "./cron";

// laneta-server services/scheduler/campaignScheduler.js: every minute, start the campaign
// steps whose `scheduledFor` has arrived (claim → audience → recipients → enqueue → roll up
// the campaign status). That logic belongs in @laneta/core/campaigns; it is passed in.
// Unlike laneta-server, two replicas can't start the same step twice (the runner's Redis lock),
// on top of the step claim itself.

/** laneta-server's cron expression: every minute. */
export const CAMPAIGN_STEPS_SCHEDULE = "* * * * *";
/** A tick that runs longer than this is probably dead; its lock expires so the next minute isn't blocked for 15. */
export const CAMPAIGN_STEPS_LOCK_TTL_MS = 5 * 60_000;

export interface CampaignStepsJobDeps {
  /** Starts every due step (laneta-server took 25 per tick); returns how many it started. */
  runDueSteps: () => Promise<number>;
}

export function campaignStepsJob({ runDueSteps }: CampaignStepsJobDeps): CronJob {
  return {
    name: "campaign-steps",
    schedule: CAMPAIGN_STEPS_SCHEDULE,
    lockTtlMs: CAMPAIGN_STEPS_LOCK_TTL_MS,
    run: async () => {
      const started = await runDueSteps();
      if (started > 0) console.info(`[campaign-steps] started ${started} step(s)`);
    },
  };
}
