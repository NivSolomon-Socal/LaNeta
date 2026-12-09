import { decorateOrder, markDeliveredManually } from "@laneta/core/tremendous";
import { jsonError } from "@/lib/http";
import { adminRoute, claimId, readOptionalJson } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/claims/:id/mark-delivered — closes an order by hand
 * `{ reason }` (required), e.g. after confirming the card arrived when the
 * webhook never did: the order becomes `delivered` (with who and why) and the
 * station `fulfilled`, together. 400 without a reason or unless the order is
 * `approved`, `delivery_failed` or `flagged`, 404 without an order. Admin or
 * superadmin, 10 a minute. Deliberately NOT behind TREMENDOUS_ENABLED, so
 * orders in flight can be closed while payouts are paused. The player gets no
 * email (the card went another way). Responds `{ success, data: <order> }`.
 * Not ported yet: the audit log entry and the admin socket event.
 */
export const POST = adminRoute("admin/rewards/mark-delivered", { sensitive: true }, async ({ req, adminId, params }) => {
  const body = await readOptionalJson(req);
  if (!body) return jsonError(400, "Invalid JSON");
  const { order } = await markDeliveredManually(claimId(params), adminId, body.reason);
  return Response.json({ success: true, data: decorateOrder(order) });
});
