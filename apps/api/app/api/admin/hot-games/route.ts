import { legacySchedulerStatus, readWorkerStatus } from "@laneta/core/admin-ops";
import { withRole } from "@/lib/auth";
import { HOT_GAME_ALERTS_JOB } from "@/lib/hot-game-alert-trigger";
import { listHotGames, parseHotGameQuery } from "@/lib/admin-hot-games";
import { withSports } from "@/lib/sports";
import { trackAdmin } from "@/lib/analytics";
import { eventIdsIn } from "@/lib/viewer";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/hot-games?search=&sport=&page=&limit=&vendor= — the hot games
 * the sports service has accumulated, filtered and paged (laneta-server
 * routes/admin.js). Admin and superadmin, or the internal API key, as there.
 * Reads the same top-events answer as the worker's alerts (days=7, no odds), so
 * it is served from the same cache entry. `scheduler` adds the worker's hot-game-alerts
 * status (laneta-server: topEventsScheduler.getStatus()).
 */
export const GET = withRole(
  ["admin", "superadmin"],
  (req, auth) => {
    const query = parseHotGameQuery(new URL(req.url));
    return withSports(req, "admin-hot-games", async (sports) => {
      const [body, worker] = await Promise.all([sports.topEvents({ days: "7", odds: "false" }), readWorkerStatus()]);
      const list = listHotGames(body, query, legacySchedulerStatus(worker, HOT_GAME_ALERTS_JOB));
      trackAdmin(auth, null, "admin_hot_games_viewed", { games_count: eventIdsIn(body, 500).length });
      return list;
    });
  },
  { allowApiKey: true },
);
