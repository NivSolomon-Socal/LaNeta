import { isEngagementSegment, listEngagementUsers } from "@laneta/core/admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { routeParam } from "@/lib/admin-outcome";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/segments/:segment — admins. :segment is one of the engagement
 * segments (active, cooling, dead): its users, paged { segment, total, page, limit,
 * totalPages, users } (?search, ?page, ?limit). Any other value is 400, as in
 * laneta-server; saved segment ids are served here once the campaign feature lands.
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    const segment = await routeParam(ctx, "id");
    if (!isEngagementSegment(segment)) return jsonError(400, "Invalid segment. Must be: active, cooling, dead");
    try {
      trackAdmin(auth, null, "admin_engagement_segments_viewed", { segment });
      return Response.json(await listEngagementUsers(segment, new URL(req.url).searchParams));
    } catch (error) {
      console.error("[admin/segments/:segment] users failed:", error);
      return jsonError(500, "Failed to get segment users");
    }
  },
  { allowApiKey: true },
);
