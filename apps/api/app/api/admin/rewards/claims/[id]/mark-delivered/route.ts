import { decorateOrder, markDeliveredManually, notifyOrderChange } from "@laneta/core/tremendous";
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
 * Audit row `rewards.claim.manual_delivered` (reason, order id); `tremendous:order:updated`
 * to the admin room (no email: notifyOrderChange skips orders closed by hand).
 */
export const POST = adminRoute("admin/rewards/mark-delivered", { sensitive: true }, async ({ req, adminId, params, audit }) => {
  const body = await readOptionalJson(req);
  if (!body) return jsonError(400, "Invalid JSON");
  const outcome = await markDeliveredManually(claimId(params), adminId, body.reason);
  await notifyOrderChange(outcome);
  const { order } = outcome;
  await audit({
    action: "rewards.claim.manual_delivered",
    targetId: claimId(params),
    targetType: "UserStation",
    details: { reason: typeof body.reason === "string" ? body.reason : null, tremendousOrderId: order.tremendousOrderId },
  });
  return Response.json({ success: true, data: decorateOrder(order) });
});
