import { getSystemHealth } from "@laneta/core/admin-ops";
import { SUPERADMIN } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { collectRedisHealth } from "@/lib/system-health";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/system/health — superadmin only, as in laneta-server.
 * { server, redis, postgres, scheduler, emailQueue, sockets }: emailQueue has the
 * BullMQ email queue's counts, sockets come from presence in Redis; scheduler
 * keeps laneta-server's shape but says "unknown" until the worker publishes it.
 */
export const GET = withRole(
  SUPERADMIN,
  async (_req, auth) => {
    try {
      trackAdmin(auth, null, "admin_system_health_viewed", {});
      return Response.json(await getSystemHealth(await collectRedisHealth()));
    } catch (error) {
      console.error("[admin/system/health] failed:", error);
      return Response.json({ error: "Failed to get system health" }, { status: 500 });
    }
  },
  { allowApiKey: true },
);
