import { getOrderForClaim } from "@laneta/core/tremendous";
import { adminRoute, claimId } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/rewards/claims/:id/order — the claim's Tremendous order with
 * the redeem link, cost, dashboard link and a stale flag, or `data: null`.
 * Admin or superadmin; not rate limited and not behind the switch (as in laneta-server).
 */
export const GET = adminRoute("admin/rewards/order", {}, async ({ params }) => {
  return Response.json({ success: true, data: await getOrderForClaim(claimId(params)) });
});
