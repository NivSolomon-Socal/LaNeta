import { getCommentStats } from "@laneta/core/comments-admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/comments/stats — admins. { data: { total, flagged, removed, bans, reportsToday } }. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth) => {
    try {
      trackAdmin(auth, null, "admin_comments_viewed", { list: "stats", filters: {} });
      return Response.json({ success: true, data: await getCommentStats() });
    } catch (error) {
      console.error("[admin/comments/stats] failed:", error);
      return jsonError(500, "Failed to fetch comment stats");
    }
  },
  { allowApiKey: true },
);
