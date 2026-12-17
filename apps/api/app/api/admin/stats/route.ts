import { getAdminStats } from "@laneta/core/admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/stats — admins. onlineUsers: users with a live Socket.io connection (presence in Redis). */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth) => {
    try {
      trackAdmin(auth, null, "admin_dashboard_viewed", {});
      return Response.json(await getAdminStats());
    } catch (error) {
      console.error("[admin/stats] failed:", error);
      return jsonError(500, "Failed to get stats");
    }
  },
  { allowApiKey: true },
);
