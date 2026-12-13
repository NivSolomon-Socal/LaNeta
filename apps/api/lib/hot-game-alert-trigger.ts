import { prisma } from "@laneta/db";
import { clientIp } from "@/lib/rate-limit";

/**
 * Starts a run of the hot-game alerts now (laneta-server: `topEventsScheduler.triggerNow()`).
 * The job lives in apps/worker, so the API can't run it itself: whoever wires the
 * worker in calls `setHotGameAlertTrigger` at startup with something that reaches it,
 * e.g. `cron.runNow("hot-game-alerts")` through a Redis message. Until then the
 * admin route answers 501.
 *
 * `run()` returns as soon as the run has started or been refused, never when it
 * finishes: laneta-server answered at once and ran it in the background.
 */
export type TriggerOutcome = "started" | "already_running";

export interface HotGameAlertTrigger {
  run(): Promise<TriggerOutcome>;
}

let trigger: HotGameAlertTrigger | undefined;

export function setHotGameAlertTrigger(next: HotGameAlertTrigger | undefined): void {
  trigger = next;
}

export function hotGameAlertTrigger(): HotGameAlertTrigger | undefined {
  return trigger;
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
