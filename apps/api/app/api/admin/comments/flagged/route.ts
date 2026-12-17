import { listFlaggedComments } from "@laneta/core/comments-admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { queryFilters, trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/comments/flagged — admins. { data: { comments, hasMore } }; cursor, limit, status (default flagged). Changed: an unknown status is a 400 (was a 500). */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, auth) => {
    try {
      const result = await listFlaggedComments(new URL(req.url).searchParams);
      if (result.error) return jsonError(400, result.error);
      trackAdmin(auth, null, "admin_comments_viewed", { list: "flagged", filters: queryFilters(req) });
      return Response.json({ success: true, data: result });
    } catch (error) {
      console.error("[admin/comments/flagged] failed:", error);
      return jsonError(500, "Failed to fetch flagged comments");
    }
  },
  { allowApiKey: true },
);
