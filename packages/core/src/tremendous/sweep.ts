import { isTremendousEnabled } from "./config";
import { notifyOrderChange } from "./notify";
import { findStuckOrders, syncOrderStatus, type Deps } from "./orders";
import type { RewardDeliveredDeps } from "../email/reward-delivered";

export interface SweepResult {
  checked: number;
  /** Orders whose status changed. */
  corrected: number;
  /** Orders that couldn't be synced (Tremendous refused or was unreachable). */
  failed: number;
  /** `creating` orders: no Tremendous id yet, so nothing to sync. They need an admin's approve-claim again. */
  skippedCreating: number;
}

/**
 * The stuck-order sweep (every 30 minutes in laneta-server): finds orders that
 * probably missed a webhook and re-syncs each one from Tremendous, with the
 * same effects as a webhook (station fulfilled, email sent). Does nothing when
 * TREMENDOUS_ENABLED isn't "true". An order that fails doesn't stop the rest.
 * The caller (a cron job in `apps/worker`) makes sure two sweeps don't overlap.
 * Returns null when the integration is off.
 */
export async function runStuckOrderSweep(deps: Deps & { email?: RewardDeliveredDeps; now?: Date } = {}): Promise<SweepResult | null> {
  if (!isTremendousEnabled()) return null;
  const orders = await findStuckOrders({ now: deps.now }, deps);
  const result: SweepResult = { checked: orders.length, corrected: 0, failed: 0, skippedCreating: 0 };

  for (const order of orders) {
    if (order.status === "creating") {
      result.skippedCreating++;
      console.warn(`[tremendous] sweep: order ${order.id} is still "creating" (no Tremendous id); an admin must approve the claim again`);
      continue;
    }
    try {
      const outcome = await syncOrderStatus(order.tremendousOrderId, deps);
      if (outcome?.changed) {
        result.corrected++;
        console.info(`[tremendous] sweep: order ${order.id} ${outcome.previousStatus} → ${outcome.order.status}`);
        await notifyOrderChange(outcome, deps.email);
      }
    } catch (error) {
      result.failed++;
      console.error(`[tremendous] sweep: order ${order.id} could not be synced: ${(error as Error).message}`);
    }
  }
  console.info(`[tremendous] sweep: ${result.checked} stuck, ${result.corrected} corrected, ${result.failed} failed, ${result.skippedCreating} still creating`);
  return result;
}
