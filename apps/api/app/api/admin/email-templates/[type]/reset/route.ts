import { isEmailTemplateType, resetEmailTemplate } from "@laneta/core/email-templates";
import { ADMIN_ROLES, adminActor, withAdminRateLimit } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { invalidateTemplateCache } from "@/lib/email-template-cache";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/email-templates/:type/reset — admins, 10 a minute. Clears the intro,
 * outro and CTA overrides of a system template; returns the row. Changed: an unknown
 * type is a 400 "Unknown template type" (laneta-server answered 500).
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const { type } = await ctx.params;
      if (typeof type !== "string" || !isEmailTemplateType(type)) return jsonError(400, "Unknown template type");
      const result = await resetEmailTemplate(adminActor(req, auth), type);
      if (result.status === "not_found") return jsonError(404, "Template not found");
      if (result.status === "not_system") return jsonError(400, "Reset only applies to system templates");
      await invalidateTemplateCache(type);
      trackAdmin(auth, null, "admin_email_template_reset", { template: type });
      return Response.json(result.template);
    } catch (error) {
      console.error("[admin/email-templates/:type/reset] failed:", error);
      return jsonError(500, "Failed to reset template");
    }
  }),
  { allowApiKey: true },
);
