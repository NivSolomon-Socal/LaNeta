import { refreshSegmentCount } from "@laneta/core/segments";
import { ADMIN_ROLES, withAdminRateLimit } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/segments/:id/refresh-count — admins, rate limited. Counts the audience and saves it; answers the segment. */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (_req, _auth, ctx) => {
    try {
      const segment = await refreshSegmentCount(await routeParam(ctx, "id"));
      if (!segment) return jsonError(404, "Segment not found");
      return Response.json(segment);
    } catch (error) {
      console.error("[admin/segments/:id/refresh-count] failed:", error);
      return jsonError(500, "Failed to refresh count");
    }
  }),
  { allowApiKey: true },
);
