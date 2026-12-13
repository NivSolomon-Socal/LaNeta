import { sendRewardDeliveredEmail, type RewardDeliveredDeps } from "../email/reward-delivered";
import { emitToAdmins } from "../realtime";
import type { StatusOutcome } from "./status";

/** laneta-server's `tremendous:order:updated` payload. The admin app only refetches; never throws. */
export function emitOrderUpdated(update: { userStationId: string | null; tremendousOrderId: string | null; status: string }): void {
  emitToAdmins("tremendous:order:updated", update);
}

/**
 * What to do after an order's status changed, for the webhook, a sync, the
 * stuck-order sweep and the admin resync. Does nothing unless `outcome.changed`,
 * so a repeated event or a replay can't email twice. Never throws.
 *
 * - delivered by Tremendous (webhook or sync): the "reward delivered" email.
 *   laneta-server sent it from the webhook only, so a delivery found by the
 *   sync job got no email. An order an admin closed by hand gets none, as before:
 *   the card was sent some other way.
 *
 * - every change: `tremendous:order:updated` to the admin room, so the admin
 *   app refreshes its claims, reward stats and balance (laneta-server sent it
 *   from create, approve-send, the webhook and mark-delivered; resync and the
 *   sweep now send it too).
 *
 * Not here yet: the player socket events (`rewards:claim_fulfilled`,
 * `rewards:claim_rejected`, `rewards:claim_failed`).
 */
export async function notifyOrderChange(outcome: StatusOutcome, deps: RewardDeliveredDeps = {}): Promise<void> {
  if (!outcome.changed) return;
  const { order, claim } = outcome;
  // A rejected or failed order has its userStationId cleared; the claim still knows it.
  emitOrderUpdated({ userStationId: claim?.userStationId ?? order.userStationId, tremendousOrderId: order.tremendousOrderId, status: order.status });
  if (order.status !== "delivered" || order.manuallyMarkedAt) return;
  if (!claim) return;
  await sendRewardDeliveredEmail(
    { id: claim.userId, email: claim.email, firstName: claim.firstName },
    {
      orderId: order.id,
      stationName: claim.stationName,
      prizeName: claim.prizeName,
      amount: order.amount,
      currency: order.currency,
      recipientEmail: order.recipientEmail,
    },
    deps,
  );
}
