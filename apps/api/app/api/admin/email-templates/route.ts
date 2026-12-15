import { listEmailTemplates } from "@laneta/core/email-templates";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/email-templates — admins. Same body as laneta-server: { items }. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth) => {
    try {
      const items = await listEmailTemplates();
      trackAdmin(auth, null, "admin_email_templates_listed", { count: items.length });
      return Response.json({ items });
    } catch (error) {
      console.error("[admin/email-templates] list failed:", error);
      return jsonError(500, "Failed to list templates");
    }
  },
  { allowApiKey: true },
);
