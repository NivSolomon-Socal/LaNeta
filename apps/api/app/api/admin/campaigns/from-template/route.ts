import { createCampaignFromTemplate } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/campaigns/from-template { templateType, name, audienceType?,
 * audienceConfig?, subject?, scheduledFor?, fromName?, fromEmail?, staticParams? } —
 * admins, rate limited. A campaign with the system template's steps (draft, or
 * scheduled when scheduledFor is set).
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth) => {
    try {
      const result = await createCampaignFromTemplate(adminActor(req, auth), await readJson(req));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json("campaign" in result ? result.campaign : null, { status: 201 });
    } catch (error) {
      console.error("[admin/campaigns/from-template] failed:", error);
      // The details are in the log; Prisma and renderer messages don't go back to the client.
      return jsonError(500, "Failed to create campaign from template");
    }
  }),
  { allowApiKey: true },
);
