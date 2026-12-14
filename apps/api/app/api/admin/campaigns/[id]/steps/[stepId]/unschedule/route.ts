import { unscheduleStep } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/steps/:stepId/unschedule — admins, rate limited. Back to draft (held); POST .../schedule re-arms a relative step. */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await unscheduleStep(adminActor(req, auth), await routeParam(ctx, "id"), await routeParam(ctx, "stepId"));
      const failure = outcomeError(result, "Step not found");
      if (failure) return failure;
      return Response.json("step" in result ? result.step : null);
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/:stepId/unschedule] failed:", error);
      return jsonError(500, "Failed to unschedule step");
    }
  }),
  { allowApiKey: true },
);
