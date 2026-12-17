import { deleteCampaign, getCampaign, updateCampaign } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/campaigns/:id — admins. The campaign with its steps in journey order. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, _auth, ctx) => {
    try {
      const campaign = await getCampaign(await routeParam(ctx, "id"));
      if (!campaign) return jsonError(404, "Campaign not found");
      return Response.json(campaign);
    } catch (error) {
      console.error("[admin/campaigns/:id] get failed:", error);
      return jsonError(500, "Failed to get campaign");
    }
  },
  { allowApiKey: true },
);

/** PATCH /api/admin/campaigns/:id — admins, rate limited. Only while draft or scheduled; send fields are copied to step 1. */
export const PATCH = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await updateCampaign(adminActor(req, auth), await routeParam(ctx, "id"), await readJson(req));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json("campaign" in result ? result.campaign : null);
    } catch (error) {
      console.error("[admin/campaigns/:id] update failed:", error);
      return jsonError(500, "Failed to update campaign");
    }
  }),
  { allowApiKey: true },
);

/** DELETE /api/admin/campaigns/:id — admins, rate limited. Only draft, canceled or failed. */
export const DELETE = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await deleteCampaign(adminActor(req, auth), await routeParam(ctx, "id"));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/campaigns/:id] delete failed:", error);
      return jsonError(500, "Failed to delete campaign");
    }
  }),
  { allowApiKey: true },
);
