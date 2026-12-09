import { approveSend, decorateOrder } from "@laneta/core/tremendous";
import { adminRoute, claimId } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/claims/:id/approve-send — step 2: approves the
 * pending Tremendous order so the gift card is sent. 404 no order, 400 unless
 * the order is `pending_approval`, 502 when Tremendous refuses. Same access,
 * limit and switch as approve-claim. Responds `{ success, data: <order> }`.
 * Not ported yet: the audit log entry and the admin socket event.
 */
export const POST = adminRoute("admin/rewards/approve-send", { sensitive: true, requiresEnabled: true }, async ({ adminId, params }) => {
  const { order } = await approveSend(claimId(params), adminId);
  return Response.json({ success: true, data: decorateOrder(order) });
});
