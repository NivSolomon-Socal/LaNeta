import { csvFilename, listUsers, usersCsv, wantsCsv } from "@laneta/core/admin";
import { ADMIN_ROLES, csvResponse } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/users — admins. Same filters, sort, paging and ?format=csv
 * (current page) as laneta-server, over active users only.
 * `segment` (active/cooling/dead) filters by email engagement.
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      const params = new URL(req.url).searchParams;
      const result = await listUsers(params);
      if (wantsCsv(params)) return csvResponse(usersCsv(result.users), csvFilename("users"));
      return Response.json(result);
    } catch (error) {
      console.error("[admin/users] list failed:", error);
      return jsonError(500, "Failed to list users");
    }
  },
  { allowApiKey: true },
);
