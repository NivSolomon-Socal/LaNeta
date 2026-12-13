import { createOrderForClaim, decorateOrder, notifyOrderChange } from "@laneta/core/tremendous";
import { adminRoute, claimId } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/claims/:id/approve-claim — step 1 of paying a claim:
 * creates the Tremendous order for a claimed station (`:id` is the claim, a
 * UserStation). Admin or superadmin, 10 a minute, and only while TREMENDOUS_ENABLED is "true"
 * (503 `tremendous_disabled` otherwise). 404 unknown claim, 400 unless the
 * station is `claimed` or the amount is out of range, 402 when Tremendous or
 * the balance can't cover it, 502 when Tremendous fails (the order stays
 * `creating`; approving again resumes it and can't pay twice).
 *
 * Responds `{ success, data: <order> }`, the order as laneta-server sent it plus
 * the redeem link, cost and dashboard link. An order that already exists is returned as it is.
 * Audit row `rewards.claim.approve_claim` (order id, amount, currency). A new or
 * changed order sends `tremendous:order:updated` to the admin room.
 */
export const POST = adminRoute("admin/rewards/approve-claim", { sensitive: true, requiresEnabled: true }, async ({ adminId, params, audit }) => {
  const { order, outcome } = await createOrderForClaim(claimId(params), adminId);
  if (outcome) await notifyOrderChange(outcome);
  await audit({
    action: "rewards.claim.approve_claim",
    targetId: claimId(params),
    targetType: "UserStation",
    details: { tremendousOrderId: order.tremendousOrderId, amount: order.amount ?? null, currency: order.currency ?? null },
  });
  return Response.json({ success: true, data: decorateOrder(order) });
});
