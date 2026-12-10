import { listEmailTemplates } from "@laneta/core/email-templates";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/email-templates — admins. Same body as laneta-server: { items }. */
export const GET = withRole(
  ADMIN_ROLES,
  async () => {
    try {
      return Response.json({ items: await listEmailTemplates() });
    } catch (error) {
      console.error("[admin/email-templates] list failed:", error);
      return jsonError(500, "Failed to list templates");
    }
  },
  { allowApiKey: true },
);
