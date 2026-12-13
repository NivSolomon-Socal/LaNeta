import { cancelCampaign } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, withAdminRateLimit } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/campaigns/:id/cancel — admins, rate limited. Cancels every open step
 * and the campaign (draft, scheduled or sending); { success, drained } where drained is
 * the number of undelivered jobs the dispatcher removed. Jobs already running still send.
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await cancelCampaign(adminActor(req, auth), await routeParam(ctx, "id"));
      if (result.status === "not_found") return jsonError(404, "Campaign not found");
      if (result.status === "bad_status") return jsonError(409, `Cannot cancel campaign in status ${result.current}`);
      return Response.json({ success: true, drained: result.drained });
    } catch (error) {
      console.error("[admin/campaigns/:id/cancel] failed:", error);
      return jsonError(500, "Failed to cancel campaign");
    }
  }),
  { allowApiKey: true },
);
