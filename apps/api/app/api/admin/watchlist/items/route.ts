import { listWatchlistItems } from "@laneta/core/admin-ops";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/watchlist/items — admins. { items, pagination }; page, limit (max 50), search, sportCode. */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, auth) => {
    try {
      trackAdmin(auth, null, "admin_watchlist_viewed", { list: "items" });
      return Response.json({ success: true, ...(await listWatchlistItems(new URL(req.url).searchParams)) });
    } catch (error) {
      console.error("[admin/watchlist/items] failed:", error);
      return jsonError(500, "Failed to fetch watchlist items");
    }
  },
  { allowApiKey: true },
);
