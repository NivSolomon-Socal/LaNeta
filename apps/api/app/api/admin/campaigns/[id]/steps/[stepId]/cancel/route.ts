import { cancelStep } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, withAdminRateLimit } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/steps/:stepId/cancel — admins, rate limited. Cancels this step only; { success, drained }. */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await cancelStep(adminActor(req, auth), await routeParam(ctx, "id"), await routeParam(ctx, "stepId"));
      if (result.status === "not_found") return jsonError(404, "Step not found");
      if (result.status === "bad_status") return jsonError(409, `Cannot cancel step in status ${result.current}`);
      return Response.json({ success: true, drained: result.drained });
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/:stepId/cancel] failed:", error);
      return jsonError(500, "Failed to cancel step");
    }
  }),
  { allowApiKey: true },
);
