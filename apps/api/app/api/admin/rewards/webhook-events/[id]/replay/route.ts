import { notifyOrderChange, replayWebhookEvent } from "@laneta/core/tremendous";
import { adminRoute, claimId } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/webhook-events/:id/replay — runs a stored event
 * again (for a failed one). 404 unknown event, 500 "Replay failed: …" if it
 * fails again. Admin or superadmin, 10 a minute, behind TREMENDOUS_ENABLED.
 * Responds `{ success, data: <event> }`.
 *
 * Changed from laneta-server: replaying an event that already took effect
 * changes nothing and sends nothing; the old replay re-sent the email.
 * Not ported yet: the audit log entry and the admin socket event.
 */
export const POST = adminRoute("admin/rewards/replay", { sensitive: true, requiresEnabled: true }, async ({ params }) => {
  const result = await replayWebhookEvent(claimId(params));
  if (result.handled.status === "applied") await notifyOrderChange(result.handled.outcome);
  return Response.json({ success: true, data: result.event });
});
