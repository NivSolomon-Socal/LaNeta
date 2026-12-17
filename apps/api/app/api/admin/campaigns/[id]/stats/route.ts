import { getCampaignStatsView } from "@laneta/core/campaigns";
import { ADMIN_ROLES } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/campaigns/:id/stats — admins. { campaign, stats, timeseries, steps, stepAggregate }. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, _auth, ctx) => {
    try {
      const result = await getCampaignStatsView(await routeParam(ctx, "id"));
      if (!result) return jsonError(404, "Campaign not found");
      return Response.json(result);
    } catch (error) {
      console.error("[admin/campaigns/:id/stats] failed:", error);
      return jsonError(500, "Failed to load campaign stats");
    }
  },
  { allowApiKey: true },
);
