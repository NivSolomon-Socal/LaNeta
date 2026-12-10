import { getEmailStats } from "@laneta/core/admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/email/stats?days — admins. Delivery stats from EmailLog. */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      return Response.json(await getEmailStats(new URL(req.url).searchParams));
    } catch (error) {
      console.error("[admin/email/stats] failed:", error);
      return jsonError(500, "Failed to get email stats");
    }
  },
  { allowApiKey: true },
);
