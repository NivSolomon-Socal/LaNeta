import { csvFilename, wantsCsv } from "@laneta/core/admin";
import { campaignRecipientsCsv, listCampaignRecipients } from "@laneta/core/campaigns";
import { ADMIN_ROLES, csvResponse } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/campaigns/:id/recipients — admins. Filters stepId, status, search
 * (email), from/to/days; sortBy/sortDir; page, limit (1-200, default 50); ?format=csv.
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, _auth, ctx) => {
    try {
      const campaignId = await routeParam(ctx, "id");
      const params = new URL(req.url).searchParams;
      const result = await listCampaignRecipients(campaignId, params);
      if (wantsCsv(params)) return csvResponse(campaignRecipientsCsv(result.items), `campaign-${campaignId}-recipients.csv`);
      return Response.json(result);
    } catch (error) {
      console.error("[admin/campaigns/:id/recipients] failed:", error);
      return jsonError(500, "Failed to list recipients");
    }
  },
  { allowApiKey: true },
);
