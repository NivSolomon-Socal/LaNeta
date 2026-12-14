import { wantsCsv } from "@laneta/core/admin";
import { campaignRecipientsCsv, listCampaignRecipients } from "@laneta/core/campaigns";
import { ADMIN_ROLES, csvResponse } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/campaigns/:id/recipients — admins. Filters stepId, status, search
 * (email), from/to/days; sortBy/sortDir; page, limit (1-200, default 50); ?format=csv
 * (every matching recipient, up to CSV_MAX_ROWS, not the page). 404 for an unknown campaign.
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, _auth, ctx) => {
    try {
      const campaignId = await routeParam(ctx, "id");
      const params = new URL(req.url).searchParams;
      const csv = wantsCsv(params);
      const result = await listCampaignRecipients(campaignId, params, undefined, { csv });
      if (!result) return jsonError(404, "Campaign not found");
      // The id comes from the URL: only safe filename characters go into the header.
      if (csv) return csvResponse(campaignRecipientsCsv(result.items), `campaign-${campaignId.replace(/[^A-Za-z0-9_-]/g, "")}-recipients.csv`);
      return Response.json(result);
    } catch (error) {
      console.error("[admin/campaigns/:id/recipients] failed:", error);
      return jsonError(500, "Failed to list recipients");
    }
  },
  { allowApiKey: true },
);
