import { withRole } from "@/lib/auth";
import { hotGameAlertTrigger, recordHotGamesTrigger } from "@/lib/hot-game-alert-trigger";
import { jsonError } from "@/lib/http";
import { RATE_LIMITS, withRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/hot-games/trigger — runs the hot-game alerts now (laneta-server
 * routes/admin.js): 10 requests a minute, 409 while a run is going, an audit-log
 * entry, and an answer that doesn't wait for the run to finish.
 *
 * 501 until apps/worker is wired in (see lib/hot-game-alert-trigger.ts).
 * The accumulation that laneta-server also ran here now happens in the sports
 * service (POST /api/top-events/populate there).
 */
export const POST = withRateLimit(
  withRole(
    ["admin", "superadmin"],
    async (req, auth) => {
      const trigger = hotGameAlertTrigger();
      if (!trigger) return jsonError(501, "Hot-game alerts are not connected to the worker yet");
      try {
        if ((await trigger.run()) === "already_running") return jsonError(409, "Scheduler is already running");
      } catch (error) {
        console.error("[admin/hot-games] trigger failed:", error);
        return jsonError(500, "Failed to trigger scheduler");
      }
      void recordHotGamesTrigger(req, auth.kind === "user" ? auth.user.id : null);
      return Response.json({ success: true, message: "Scheduler triggered" });
    },
    { allowApiKey: true },
  ),
  RATE_LIMITS.sensitive,
);
