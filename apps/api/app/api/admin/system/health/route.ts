import { getSystemHealth } from "@laneta/core/admin-ops";
import { SUPERADMIN } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { collectRedisHealth } from "@/lib/system-health";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/system/health — superadmin only, as in laneta-server.
 * { server, redis, postgres, scheduler, emailQueue, sockets }. scheduler and
 * emailQueue are { available: false, status: "unknown", reason } until the
 * worker reports them; sockets are 0 until its realtime gateway is registered.
 */
export const GET = withRole(
  SUPERADMIN,
  async () => {
    try {
      return Response.json(await getSystemHealth(await collectRedisHealth()));
    } catch (error) {
      console.error("[admin/system/health] failed:", error);
      return Response.json({ error: "Failed to get system health" }, { status: 500 });
    }
  },
  { allowApiKey: true },
);
