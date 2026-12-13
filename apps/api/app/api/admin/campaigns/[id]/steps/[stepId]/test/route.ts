import { sendStepTest } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/steps/:stepId/test { email, params } — admins, rate limited. The step to one address, subject "[TEST] ...", sent directly. */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await sendStepTest(adminActor(req, auth), await routeParam(ctx, "id"), await routeParam(ctx, "stepId"), await readJson(req));
      const failure = outcomeError(result, "Step not found");
      if (failure) return failure;
      return Response.json({ success: true, resendId: "resendId" in result ? result.resendId : undefined });
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/:stepId/test] failed:", error);
      return jsonError(500, "Failed to send test email");
    }
  }),
  { allowApiKey: true },
);
