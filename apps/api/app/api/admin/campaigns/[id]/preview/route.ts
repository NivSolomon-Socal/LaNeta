import { previewCampaign } from "@laneta/core/campaigns";
import { ADMIN_ROLES, readJson } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/campaigns/:id/preview { params } — admins. Step 1 rendered { html, subject, detectedVariables }; sends nothing. */
export const POST = withRole(
  ADMIN_ROLES,
  async (req, _auth, ctx) => {
    try {
      const result = await previewCampaign(await routeParam(ctx, "id"), await readJson(req));
      if (!result) return jsonError(404, "Campaign not found");
      return Response.json(result);
    } catch (error) {
      console.error("[admin/campaigns/:id/preview] failed:", error);
      return jsonError(500, "Failed to render preview");
    }
  },
  { allowApiKey: true },
);
