import { getStatsTrends } from "@laneta/core/admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/stats/trends?days= — admins. Empty until the daily snapshot job moves to the worker. */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      return Response.json(await getStatsTrends(new URL(req.url).searchParams.get("days")));
    } catch (error) {
      console.error("[admin/stats/trends] failed:", error);
      return jsonError(500, "Failed to get stats trends");
    }
  },
  { allowApiKey: true },
);
