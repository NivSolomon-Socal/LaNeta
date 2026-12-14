import type { CronJob } from "./cron";

// laneta-server services/scheduler/digestScheduler.js. Only the suppression part of the old
// digest is left: turn off alerts for dead users, then for users with 5 unopened emails in a
// row, then check the deliverability rates (a rate over its threshold emails ALERT_EMAILS and
// fails the run). The three steps are passed in (they come from the admin / engagement code).

/** laneta-server's cron expression: Monday 09:00 (Mexico City time, the runner's default zone). */
export const DIGEST_SCHEDULE = "0 9 * * 1";
/** laneta-server: users with this many unopened emails in a row are suppressed. */
export const CONSECUTIVE_UNOPENED_LIMIT = 5;

export interface DigestStep {
  name: string;
  run: () => Promise<unknown>;
}

export interface DigestJobDeps {
  suppressDeadUsers: () => Promise<unknown>;
  suppressConsecutiveUnopenedUsers: (limit: number) => Promise<unknown>;
  checkDeliverabilityRates: () => Promise<unknown>;
}

export function digestJob(deps: DigestJobDeps): CronJob {
  const steps: DigestStep[] = [
    { name: "suppressDeadUsers", run: deps.suppressDeadUsers },
    { name: "suppressConsecutiveUnopenedUsers", run: () => deps.suppressConsecutiveUnopenedUsers(CONSECUTIVE_UNOPENED_LIMIT) },
    { name: "checkDeliverabilityRates", run: deps.checkDeliverabilityRates },
  ];
  return {
    name: "digest",
    schedule: DIGEST_SCHEDULE,
    run: async () => {
      // laneta-server stopped at the first failure; each step is independent, so run them all
      // and fail the run at the end if any step did.
      const failures: string[] = [];
      for (const step of steps) {
        try {
          const result = await step.run();
          console.info(`[digest] ${step.name} done`, result ?? "");
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(`[digest] ${step.name} failed:`, message);
          failures.push(`${step.name}: ${message}`);
        }
      }
      if (failures.length > 0) throw new Error(failures.join("; "));
    },
  };
}
