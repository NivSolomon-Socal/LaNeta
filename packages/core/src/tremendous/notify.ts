import { sendRewardDeliveredEmail, type RewardDeliveredDeps } from "../email/reward-delivered";
import type { StatusOutcome } from "./status";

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
 * Not here yet: the player and admin socket events (`rewards:claim_fulfilled`,
 * `rewards:claim_rejected`, `rewards:claim_failed`, `tremendous:order:updated`),
 * which need the Socket.io server in `apps/worker`.
 */
export async function notifyOrderChange(outcome: StatusOutcome, deps: RewardDeliveredDeps = {}): Promise<void> {
  if (!outcome.changed) return;
  const { order, claim } = outcome;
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
