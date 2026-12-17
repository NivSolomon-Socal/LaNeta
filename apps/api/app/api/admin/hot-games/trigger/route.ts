import { withRole } from "@/lib/auth";
import { hotGameAlertTrigger, recordHotGamesTrigger } from "@/lib/hot-game-alert-trigger";
import { jsonError } from "@/lib/http";
import { RATE_LIMITS, withRateLimit } from "@/lib/rate-limit";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/hot-games/trigger — runs the hot-game alerts now (laneta-server
 * routes/admin.js): 10 requests a minute, 409 while a run is going, an audit-log
 * entry, and an answer that doesn't wait for the run to finish.
 *
 * The run happens in apps/worker, asked for over Redis (lib/hot-game-alert-trigger.ts).
 * 503 when no worker can take it: none running, it doesn't run the hot-game alerts
 * (API_URL unset there), or Redis is unreachable (laneta-server ran it in-process).
 * The accumulation that laneta-server also ran here now happens in the sports
 * service (POST /api/top-events/populate there).
 */
export const POST = withRateLimit(
  withRole(
    ["admin", "superadmin"],
    async (req, auth) => {
      try {
        const outcome = await hotGameAlertTrigger().run();
        if (outcome === "already_running") return jsonError(409, "Scheduler is already running");
        if (outcome === "unavailable") return jsonError(503, "The worker is not available to run the scheduler");
      } catch (error) {
        console.error("[admin/hot-games] trigger failed:", error);
        return jsonError(500, "Failed to trigger scheduler");
      }
      void recordHotGamesTrigger(req, auth.kind === "user" ? auth.user.id : null);
      trackAdmin(auth, null, "admin_hot_games_triggered", { accepted: true });
      return Response.json({ success: true, message: "Scheduler triggered" });
    },
    { allowApiKey: true },
  ),
  RATE_LIMITS.sensitive,
);
