import { decorateOrder, getOrderForClaim, notifyOrderChange, syncOrderStatus, TremendousError } from "@laneta/core/tremendous";
import { adminRoute, claimId } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/claims/:id/resync — asks Tremendous for the order's
 * current state and applies it, for when a webhook was missed. 404 without an
 * order, 502 when Tremendous fails. Same access, limit and switch as
 * approve-claim. Responds `{ success, data: <order> }`.
 *
 * Changed from laneta-server: a delivered order found here now fulfils the
 * station and emails the player, like the webhook (the old sync only wrote the status).
 * Audit row `rewards.claim.resync` (order id, new status). Not ported yet: the admin socket event (worker).
 */
export const POST = adminRoute("admin/rewards/resync", { sensitive: true, requiresEnabled: true }, async ({ params, audit }) => {
  const order = await getOrderForClaim(claimId(params));
  if (!order) throw new TremendousError("No Tremendous order for this claim", 404);
  const outcome = await syncOrderStatus(order.tremendousOrderId);
  if (outcome) await notifyOrderChange(outcome);
  await audit({
    action: "rewards.claim.resync",
    targetId: claimId(params),
    targetType: "UserStation",
    details: { tremendousOrderId: order.tremendousOrderId, newStatus: (outcome?.order ?? order).status },
  });
  return Response.json({ success: true, data: outcome ? decorateOrder(outcome.order) : order });
});
