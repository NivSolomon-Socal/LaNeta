import {
  deleteEmailTemplate,
  getEmailTemplate,
  isEmailTemplateType,
  saveEmailTemplate,
} from "@laneta/core/email-templates";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { invalidateTemplateCache } from "@/lib/email-template-cache";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<Record<string, string | string[]>> };

async function routeType(ctx: Ctx): Promise<string> {
  const { type } = await ctx.params;
  return typeof type === "string" ? type : "";
}

/** GET /api/admin/email-templates/:type — admins. The EmailTemplate row. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth, ctx) => {
    try {
      const type = await routeType(ctx);
      if (!isEmailTemplateType(type)) return jsonError(400, "Unknown template type");
      const template = await getEmailTemplate(type);
      if (!template) return jsonError(404, "Template not found");
      trackAdmin(auth, null, "admin_email_template_viewed", { template: type });
      return Response.json(template);
    } catch (error) {
      console.error("[admin/email-templates/:type] get failed:", error);
      return jsonError(500, "Failed to get template");
    }
  },
  { allowApiKey: true },
);

/**
 * PUT /api/admin/email-templates/:type { subject?, introHtml?, outroHtml?, ctaText?, ctaUrl?,
 * htmlContent?, isActive? } — admins, 10 a minute. Creates the row when missing (subject required).
 * System templates refuse htmlContent. Returns the saved row.
 */
export const PUT = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const type = await routeType(ctx);
      if (!isEmailTemplateType(type)) return jsonError(400, "Unknown template type");
      const body = await readJson(req);
      const result = await saveEmailTemplate(adminActor(req, auth), type, body);
      if (result.status === "system_html") {
        return jsonError(400, "htmlContent cannot be set on system templates (body is code-controlled)");
      }
      if (result.status === "subject_required") return jsonError(400, "subject is required to create a template");
      await invalidateTemplateCache(type);
      trackAdmin(auth, null, "admin_email_template_updated", {
        template: type,
        changed_fields: body && typeof body === "object" ? Object.keys(body) : [],
      });
      return Response.json(result.template);
    } catch (error) {
      console.error("[admin/email-templates/:type] update failed:", error);
      return jsonError(500, "Failed to update template");
    }
  }),
  { allowApiKey: true },
);

/**
 * DELETE /api/admin/email-templates/:type — admins, 10 a minute. System templates
 * can't be deleted (409), only reset. Changed: laneta-server answered 500 for an
 * unknown type; it is a 400 "Unknown template type" like the other routes.
 */
export const DELETE = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const type = await routeType(ctx);
      if (!isEmailTemplateType(type)) return jsonError(400, "Unknown template type");
      const result = await deleteEmailTemplate(adminActor(req, auth), type);
      if (result.status === "not_found") return jsonError(404, "Template not found");
      if (result.status === "system") {
        return jsonError(409, "System templates cannot be deleted. Use the reset endpoint to clear overrides.");
      }
      await invalidateTemplateCache(type);
      trackAdmin(auth, null, "admin_email_template_deleted", { template: type });
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/email-templates/:type] delete failed:", error);
      return jsonError(500, "Failed to delete template");
    }
  }),
  { allowApiKey: true },
);
