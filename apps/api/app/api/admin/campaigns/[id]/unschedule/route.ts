import { unscheduleCampaign } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/unschedule — admins, rate limited. A scheduled campaign (and step 1) back to draft. */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await unscheduleCampaign(adminActor(req, auth), await routeParam(ctx, "id"));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json("campaign" in result ? result.campaign : null);
    } catch (error) {
      console.error("[admin/campaigns/:id/unschedule] failed:", error);
      return jsonError(500, "Failed to unschedule campaign");
    }
  }),
  { allowApiKey: true },
);
