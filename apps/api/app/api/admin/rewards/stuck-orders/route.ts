import { findStuckOrders } from "@laneta/core/tremendous";
import { adminRoute } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/rewards/stuck-orders — orders that probably missed a webhook:
 * `creating` over 5 minutes, `pending_approval` over 24 hours, `approved` over
 * 15 minutes without a webhook. Oldest first, at most 200. Admin or superadmin.
 */
export const GET = adminRoute("admin/rewards/stuck-orders", {}, async () => {
  return Response.json({ success: true, data: await findStuckOrders() });
});
