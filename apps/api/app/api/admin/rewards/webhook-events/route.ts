import { listWebhookEvents } from "@laneta/core/tremendous";
import { adminRoute } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/rewards/webhook-events?status=failed|processed|pending —
 * the 100 most recent stored Tremendous webhook events (any status without
 * the parameter), newest first. Admin or superadmin.
 */
export const GET = adminRoute("admin/rewards/webhook-events", {}, async ({ req }) => {
  const status = new URL(req.url).searchParams.get("status");
  return Response.json({ success: true, data: await listWebhookEvents(status) });
});
