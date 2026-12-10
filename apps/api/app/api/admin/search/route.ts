import { searchUsers } from "@laneta/core/admin";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/search?q= — admins. Top 5 active users by email or name; under 2 characters → none. */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      return Response.json({ users: await searchUsers(new URL(req.url).searchParams.get("q") ?? "") });
    } catch (error) {
      console.error("[admin/search] failed:", error);
      return jsonError(500, "Failed to search");
    }
  },
  { allowApiKey: true },
);
