import { createStep, listSteps } from "@laneta/core/campaigns";
import { ADMIN_ROLES, adminActor, readJson, withAdminRateLimit } from "@/lib/admin";
import { outcomeError, routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/campaigns/:id/steps — admins. { items }: the steps in journey order. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, _auth, ctx) => {
    try {
      return Response.json({ items: await listSteps(await routeParam(ctx, "id")) });
    } catch (error) {
      console.error("[admin/campaigns/:id/steps] list failed:", error);
      return jsonError(500, "Failed to list steps");
    }
  },
  { allowApiKey: true },
);

/** POST /api/admin/campaigns/:id/steps — admins, rate limited. Appends a step (not to a canceled campaign). */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth, ctx) => {
    try {
      const result = await createStep(adminActor(req, auth), await routeParam(ctx, "id"), await readJson(req));
      const failure = outcomeError(result, "Campaign not found");
      if (failure) return failure;
      return Response.json("step" in result ? result.step : null, { status: 201 });
    } catch (error) {
      console.error("[admin/campaigns/:id/steps] create failed:", error);
      return jsonError(500, "Failed to create step");
    }
  }),
  { allowApiKey: true },
);
