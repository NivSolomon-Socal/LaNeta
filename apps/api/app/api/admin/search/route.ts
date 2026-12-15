import { searchUsers } from "@laneta/core/admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/search?q= — admins. Top 5 active users by email or name; under 2 characters → none. */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, auth) => {
    try {
      const query = new URL(req.url).searchParams.get("q") ?? "";
      const users = await searchUsers(query);
      trackAdmin(auth, null, "admin_search_performed", { query, results_count: users.length });
      return Response.json({ users });
    } catch (error) {
      console.error("[admin/search] failed:", error);
      return jsonError(500, "Failed to search");
    }
  },
  { allowApiKey: true },
);
