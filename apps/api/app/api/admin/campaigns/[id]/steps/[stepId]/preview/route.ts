import { previewStep } from "@laneta/core/campaigns";
import { ADMIN_ROLES, readJson } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/steps/:stepId/preview { params } — admins. The step rendered { html, subject, detectedVariables }. */
export const POST = withRole(
  ADMIN_ROLES,
  async (req, _auth, ctx) => {
    try {
      const result = await previewStep(await routeParam(ctx, "id"), await routeParam(ctx, "stepId"), await readJson(req));
      if (!result) return jsonError(404, "Step not found");
      return Response.json(result);
    } catch (error) {
      console.error("[admin/campaigns/:id/steps/:stepId/preview] failed:", error);
      return jsonError(500, "Failed to render preview");
    }
  },
  { allowApiKey: true },
);
