import { getOnlineUsers } from "@laneta/core/admin-ops";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/notifications/online-users — admins. { count, users }; users with a live Socket.io connection (presence in Redis), each with its socketCount. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth) => {
    try {
      const online = await getOnlineUsers();
      const count = Array.isArray(online) ? online.length : Number((online as { count?: unknown }).count) || 0;
      trackAdmin(auth, null, "admin_online_users_viewed", { count });
      return Response.json(online);
    } catch (error) {
      console.error("[admin/notifications/online-users] failed:", error);
      return jsonError(500, "Failed to get online users");
    }
  },
  { allowApiKey: true },
);
