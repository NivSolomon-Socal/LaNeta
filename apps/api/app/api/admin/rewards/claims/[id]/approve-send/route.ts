import { approveSend, decorateOrder, notifyOrderChange } from "@laneta/core/tremendous";
import { adminRoute, claimId } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/claims/:id/approve-send — step 2: approves the
 * pending Tremendous order so the gift card is sent. 404 no order, 400 unless
 * the order is `pending_approval`, 502 when Tremendous refuses. Same access,
 * limit and switch as approve-claim. Responds `{ success, data: <order> }`.
 * Audit row `rewards.claim.approve_send`; `tremendous:order:updated` to the admin room.
 */
export const POST = adminRoute("admin/rewards/approve-send", { sensitive: true, requiresEnabled: true }, async ({ adminId, params, audit }) => {
  const outcome = await approveSend(claimId(params), adminId);
  await notifyOrderChange(outcome);
  const { order } = outcome;
  await audit({ action: "rewards.claim.approve_send", targetId: claimId(params), targetType: "UserStation", details: { tremendousOrderId: order.tremendousOrderId } });
  return Response.json({ success: true, data: decorateOrder(order) });
});
