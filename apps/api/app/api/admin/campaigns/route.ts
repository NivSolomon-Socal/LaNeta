import { csvFilename, wantsCsv } from "@laneta/core/admin";
import { campaignsCsv, createCampaign, listCampaigns } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, csvResponse, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/campaigns — admins. Filters status, search, createdById, from/to/days,
 * sentFrom/sentTo; sortBy/sortDir; page, limit (1-100); ?format=csv (every matching
 * campaign, up to CSV_MAX_ROWS, not the page).
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      const params = new URL(req.url).searchParams;
      const csv = wantsCsv(params);
      const result = await listCampaigns(params, undefined, { csv });
      if (csv) return csvResponse(campaignsCsv(result.items), csvFilename("campaigns"));
      return Response.json(result);
    } catch (error) {
      console.error("[admin/campaigns] list failed:", error);
      return jsonError(500, "Failed to list campaigns");
    }
  },
  { allowApiKey: true },
);

/**
 * POST /api/admin/campaigns — admins, rate limited. Creates the campaign and its step 1;
 * with scheduledFor both start "scheduled". Needs a signed-in admin (they own it).
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth) => {
    try {
      const result = await createCampaign(adminActor(req, auth), await readJson(req));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json("campaign" in result ? result.campaign : null, { status: 201 });
    } catch (error) {
      console.error("[admin/campaigns] create failed:", error);
      return jsonError(500, "Failed to create campaign");
    }
  }),
  { allowApiKey: true },
);
