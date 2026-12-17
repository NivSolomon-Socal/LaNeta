import { csvFilename, listUsers, usersCsv, wantsCsv } from "@laneta/core/admin";
import { ADMIN_ROLES, csvResponse } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { queryFilters, trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/users — admins. Same filters, sort, paging and ?format=csv
 * (current page) as laneta-server, over active users only.
 * Not ported yet: the engagement `segment` filter (ignored).
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, auth) => {
    try {
      const params = new URL(req.url).searchParams;
      const result = await listUsers(params);
      const page = Number(params.get("page"));
      trackAdmin(auth, null, "admin_users_listed", {
        filters: queryFilters(req),
        page: Number.isFinite(page) && page > 0 ? page : null,
        format: (wantsCsv(params) ? "csv" : "json"),
      });
      if (wantsCsv(params)) return csvResponse(usersCsv(result.users), csvFilename("users"));
      return Response.json(result);
    } catch (error) {
      console.error("[admin/users] list failed:", error);
      return jsonError(500, "Failed to list users");
    }
  },
  { allowApiKey: true },
);
