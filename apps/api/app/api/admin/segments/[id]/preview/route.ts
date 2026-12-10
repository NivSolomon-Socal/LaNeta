import { previewSegment } from "@laneta/core/segments";
import { ADMIN_ROLES } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/segments/:id/preview — admins. The saved audience's { count, sample }; saves nothing. */
export const POST = withRole(
  ADMIN_ROLES,
  async (_req, _auth, ctx) => {
    try {
      const result = await previewSegment(await routeParam(ctx, "id"));
      if (!result) return jsonError(404, "Segment not found");
      return Response.json(result);
    } catch (error) {
      console.error("[admin/segments/:id/preview] failed:", error);
      return jsonError(500, "Failed to preview segment");
    }
  },
  { allowApiKey: true },
);
