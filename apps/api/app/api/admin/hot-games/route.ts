import { withRole } from "@/lib/auth";
import { listHotGames, parseHotGameQuery } from "@/lib/admin-hot-games";
import { withSports } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/hot-games?search=&sport=&page=&limit=&vendor= — the hot games
 * the sports service has accumulated, filtered and paged (laneta-server
 * routes/admin.js). Admin and superadmin, or the internal API key, as there.
 * Reads the same top-events answer as the worker's alerts (days=7, no odds), so
 * it is served from the same cache entry.
 */
export const GET = withRole(
  ["admin", "superadmin"],
  (req) => {
    const query = parseHotGameQuery(new URL(req.url));
    return withSports(req, "admin-hot-games", async (sports) => listHotGames(await sports.topEvents({ days: "7", odds: "false" }), query));
  },
  { allowApiKey: true },
);
