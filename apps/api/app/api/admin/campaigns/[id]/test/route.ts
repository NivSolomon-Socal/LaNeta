import { sendCampaignTest } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/test { email, params } — admins, rate limited. Step 1 to one address, subject "[TEST] ...", sent directly (502 when the sender refuses). */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await sendCampaignTest(adminActor(req, auth), await routeParam(ctx, "id"), await readJson(req));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json({ success: true, resendId: "resendId" in result ? result.resendId : undefined });
    } catch (error) {
      console.error("[admin/campaigns/:id/test] failed:", error);
      return jsonError(500, "Failed to send test email");
    }
  }),
  { allowApiKey: true },
);
