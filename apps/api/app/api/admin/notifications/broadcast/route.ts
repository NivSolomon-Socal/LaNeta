import { broadcastNotification } from "@laneta/core/admin-ops";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/notifications/broadcast { title, message, type? = "info" } — admins.
 * { success, recipientCount }. Sends the `notification` event to every connected
 * browser (through the worker's Socket.io); recipientCount = users online then.
 * The event carries only title, message, type: not the admin's email (laneta-server
 * sent it as sentBy to every user). Who sent it is in the audit log.
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth) => {
    try {
      const body = ((await readJson(req)) ?? {}) as { title?: unknown; message?: unknown; type?: unknown };
      const { title, message } = body;
      if (typeof title !== "string" || !title || typeof message !== "string" || !message) {
        // laneta-server's body has no `success` here.
        return Response.json({ error: "Missing required fields: title, message" }, { status: 400 });
      }
      const type = typeof body.type === "string" ? body.type : undefined;
      const result = await broadcastNotification(adminActor(req, auth), { title, message, type });
      trackAdmin(auth, null, "admin_broadcast_sent", {
        title,
        body: message,
        type: type ?? null,
        recipients_count: result.recipientCount ?? null,
      });
      return Response.json({ success: true, ...result });
    } catch (error) {
      console.error("[admin/notifications/broadcast] failed:", error);
      return Response.json({ error: "Failed to broadcast notification" }, { status: 500 });
    }
  }),
  { allowApiKey: true },
);
