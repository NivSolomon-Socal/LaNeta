import { scheduleCampaign } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/campaigns/:id/schedule { runAt } — admins, rate limited. Schedules
 * the campaign and its step 1 for a future time (callable again to move it). The
 * scheduler that fires it is in the worker; until then nothing sends it.
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await scheduleCampaign(adminActor(req, auth), await routeParam(ctx, "id"), await readJson(req));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json("campaign" in result ? result.campaign : null);
    } catch (error) {
      console.error("[admin/campaigns/:id/schedule] failed:", error);
      return jsonError(500, "Failed to schedule campaign");
    }
  }),
  { allowApiKey: true },
);
