import { deleteStep, getStep, updateStep } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/campaigns/:id/steps/:stepId — admins. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, _auth, ctx) => {
    try {
      const step = await getStep(await routeParam(ctx, "id"), await routeParam(ctx, "stepId"));
      if (!step) return jsonError(404, "Step not found");
      return Response.json(step);
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/:stepId] get failed:", error);
      return jsonError(500, "Failed to get step");
    }
  },
  { allowApiKey: true },
);

/** PATCH /api/admin/campaigns/:id/steps/:stepId — admins, rate limited. In draft, scheduled or waiting. */
export const PATCH = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await updateStep(adminActor(req, auth), await routeParam(ctx, "id"), await routeParam(ctx, "stepId"), await readJson(req));
      const failure = outcomeError(result, "Step not found");
      if (failure) return failure;
      return Response.json("step" in result ? result.step : null);
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/:stepId] update failed:", error);
      return jsonError(500, "Failed to update step");
    }
  }),
  { allowApiKey: true },
);

/** DELETE /api/admin/campaigns/:id/steps/:stepId — admins, rate limited. Draft steps only; the rest are renumbered. */
export const DELETE = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await deleteStep(adminActor(req, auth), await routeParam(ctx, "id"), await routeParam(ctx, "stepId"));
      const failure = outcomeError(result, "Step not found");
      if (failure) return failure;
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/:stepId] delete failed:", error);
      return jsonError(500, "Failed to delete step");
    }
  }),
  { allowApiKey: true },
);
