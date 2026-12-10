import { triggerHotGames } from "@laneta/core/admin-ops";
import { ADMIN_ROLES, adminActor, withAdminRateLimit } from "@/lib/admin";
import { withRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/hot-games/trigger — admins, sensitive rate limit. Starts the
 * top-events scheduler without waiting: 200 { success, message }, 409 if it is
 * already running, 503 until the worker registers the scheduler (nothing is
 * started or audited then). Audited as hot_games.trigger.
 */
export const POST = withRole(
  ADMIN_ROLES,
  withAdminRateLimit(async (req, auth) => {
    try {
      const result = await triggerHotGames(adminActor(req, auth));
      if (result === "already_running") return Response.json({ error: "Scheduler is already running" }, { status: 409 });
      if (result === "unavailable") return Response.json({ error: "Scheduler is not connected to the API yet" }, { status: 503 });
      return Response.json({ success: true, message: "Scheduler triggered" });
    } catch (error) {
      console.error("[admin/hot-games/trigger] failed:", error);
      return Response.json({ error: "Failed to trigger scheduler" }, { status: 500 });
    }
  }),
  { allowApiKey: true },
);
