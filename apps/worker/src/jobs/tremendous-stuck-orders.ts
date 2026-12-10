import type { CronJob } from "./cron";

// laneta-server services/scheduler/tremendousStuckOrderScheduler.js. The sweep itself
// (find orders that missed a webhook, re-sync them from Tremendous) is `runStuckOrderSweep`
// in @laneta/core/tremendous; it is passed in, so this job doesn't depend on that package
// until the tremendous feature is merged. The branch that merges it adds the job to registry.ts:
//   tremendousStuckOrdersJob({ sweep: runStuckOrderSweep })

/** laneta-server's cron expression: every 30 minutes (Mexico City time, the runner's default zone). */
export const TREMENDOUS_STUCK_ORDERS_SCHEDULE = "*/30 * * * *";

export interface StuckOrderSweepResult {
  checked: number;
  corrected: number;
  failed: number;
  skippedCreating: number;
}

export interface TremendousStuckOrdersJobDeps {
  /** `runStuckOrderSweep`: null when the integration is off (TREMENDOUS_ENABLED isn't "true"). */
  sweep: () => Promise<StuckOrderSweepResult | null>;
}

export function tremendousStuckOrdersJob({ sweep }: TremendousStuckOrdersJobDeps): CronJob {
  return {
    name: "tremendous-stuck-orders",
    schedule: TREMENDOUS_STUCK_ORDERS_SCHEDULE,
    run: async () => {
      const result = await sweep();
      if (!result) return; // integration off: nothing to do
      if (result.checked === 0) return;
      console.info(
        `[tremendous-stuck-orders] checked ${result.checked}: corrected ${result.corrected}, failed ${result.failed}, creating (needs an admin) ${result.skippedCreating}`,
      );
      // Orders that could not be synced fail the run, so /health and Sentry show it.
      if (result.failed > 0) throw new Error(`${result.failed} of ${result.checked} stuck orders could not be synced`);
    },
  };
}
