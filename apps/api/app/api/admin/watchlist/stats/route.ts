import { getWatchlistStats } from "@laneta/core/admin-ops";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/watchlist/stats — admins. { stats } over upcoming items of
 * active users. stats.scheduler is { available: false, status: "unknown", reason }
 * until the worker reports it.
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth) => {
    try {
      trackAdmin(auth, null, "admin_watchlist_viewed", { list: "stats" });
      return Response.json({ success: true, stats: await getWatchlistStats() });
    } catch (error) {
      console.error("[admin/watchlist/stats] failed:", error);
      return jsonError(500, "Failed to fetch watchlist stats");
    }
  },
  { allowApiKey: true },
);
