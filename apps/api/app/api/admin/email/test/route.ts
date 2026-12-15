import { sendTestEmail, TEST_EMAIL_TYPES } from "@laneta/core/admin";
import { resendSender } from "@laneta/core/email";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/email/test { to, type } — admins, rate limited. Same errors as
 * laneta-server; changed: type is welcome or admin_notification (the testimonial
 * and odds_movement templates aren't ported yet).
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth) => {
    try {
      const body = (await readJson(req)) as { to?: unknown; type?: unknown } | null;
      const result = await sendTestEmail(adminActor(req, auth), body ?? {}, { sender: resendSender() });
      if (result.status === "missing_fields") return jsonError(400, "Missing required fields: to, type");
      if (result.status === "invalid_type") {
        return jsonError(400, `Invalid type. Must be one of: ${TEST_EMAIL_TYPES.join(", ")}`);
      }
      if (result.status === "failed") return jsonError(500, result.error);
      trackAdmin(auth, null, "admin_test_email_sent", { template: String(body?.type), to_email: String(body?.to) });
      return Response.json({ success: true, resendId: result.resendId });
    } catch (error) {
      console.error("[admin/email/test] failed:", error);
      return jsonError(500, "Failed to send test email");
    }
  }),
  { allowApiKey: true },
);
