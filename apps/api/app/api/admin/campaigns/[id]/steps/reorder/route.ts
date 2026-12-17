import { reorderSteps } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/steps/reorder { stepIds } — admins, rate limited. Every step, in the new order; refused once a step has run. */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await reorderSteps(adminActor(req, auth), await routeParam(ctx, "id"), await readJson(req));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/reorder] failed:", error);
      return jsonError(500, "Failed to reorder steps");
    }
  }),
  { allowApiKey: true },
);
