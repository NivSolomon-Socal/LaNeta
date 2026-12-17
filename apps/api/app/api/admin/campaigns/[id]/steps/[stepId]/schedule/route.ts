import { scheduleStep } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/steps/:stepId/schedule { runAt } — admins, rate limited. Absolute-trigger steps in draft or scheduled. The worker's scheduler fires it. */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await scheduleStep(adminActor(req, auth), await routeParam(ctx, "id"), await routeParam(ctx, "stepId"), await readJson(req));
      const failure = outcomeError(result, "Step not found");
      if (failure) return failure;
      return Response.json("step" in result ? result.step : null);
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/:stepId/schedule] failed:", error);
      return jsonError(500, "Failed to schedule step");
    }
  }),
  { allowApiKey: true },
);
