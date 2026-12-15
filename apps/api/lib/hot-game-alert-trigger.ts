import { requestCronRun, type CronRunRequestOutcome } from "@laneta/core/admin-ops";
import { prisma } from "@laneta/db";
import { clientIp } from "@/lib/rate-limit";

/**
 * Starts a run of the hot-game alerts now (laneta-server: `topEventsScheduler.triggerNow()`).
 * The job runs in apps/worker, so the default trigger asks the worker over Redis
 * (`requestCronRun` in @laneta/core/admin-ops): "unavailable" when no worker is running,
 * it doesn't run the job (no API_URL there), or the API has no Redis.
 * Tests replace it with `setHotGameAlertTrigger`.
 *
 * `run()` returns as soon as the run has been requested or refused, never when it
 * finishes: laneta-server answered at once and ran it in the background.
 */
export type TriggerOutcome = CronRunRequestOutcome;

export interface HotGameAlertTrigger {
  run(): Promise<TriggerOutcome>;
}

export const HOT_GAME_ALERTS_JOB = "hot-game-alerts";

export const workerHotGameAlertTrigger: HotGameAlertTrigger = {
  run: () => requestCronRun(HOT_GAME_ALERTS_JOB),
};

let trigger: HotGameAlertTrigger | undefined;

/** Replaces the trigger (tests); undefined goes back to the worker one. */
export function setHotGameAlertTrigger(next: HotGameAlertTrigger | undefined): void {
  trigger = next;
}

export function hotGameAlertTrigger(): HotGameAlertTrigger {
  return trigger ?? workerHotGameAlertTrigger;
}

/**
 * AuditLog row for a manual trigger (laneta-server `logAdminAction(req, "hot_games.trigger")`).
 * `adminId` is null for the internal API key. Never throws: the run is already going,
 * and laneta-server also wrote the log without waiting for it.
 */
export async function recordHotGamesTrigger(req: Request, adminId: string | null): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: { adminId, action: "hot_games.trigger", targetType: "hot_games", ipAddress: clientIp(req) },
    });
  } catch (error) {
    console.error("[admin/hot-games] could not write the audit log:", error);
  }
}
