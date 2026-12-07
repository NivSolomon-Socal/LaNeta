import { getAdminStats } from "@laneta/core/admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/stats — admins. Not ported yet: onlineUsers is 0 until sockets run in the worker. */
export const GET = withRole(
  ADMIN_ROLES,
  async () => {
    try {
      return Response.json(await getAdminStats());
    } catch (error) {
      console.error("[admin/stats] failed:", error);
      return jsonError(500, "Failed to get stats");
    }
  },
  { allowApiKey: true },
);
