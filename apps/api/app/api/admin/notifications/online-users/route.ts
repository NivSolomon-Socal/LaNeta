import { getOnlineUsers } from "@laneta/core/admin-ops";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/notifications/online-users — admins. { count, users }; { count: 0, users: [] } until the worker's realtime gateway is registered. */
export const GET = withRole(
  ADMIN_ROLES,
  async () => {
    try {
      return Response.json(await getOnlineUsers());
    } catch (error) {
      console.error("[admin/notifications/online-users] failed:", error);
      return jsonError(500, "Failed to get online users");
    }
  },
  { allowApiKey: true },
);
