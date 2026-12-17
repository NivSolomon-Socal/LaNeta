import { csvFilename, emailLogsCsv, listEmailLogs, wantsCsv } from "@laneta/core/admin";
import { ADMIN_ROLES, csvResponse } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { queryFilters, trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/email/logs — admins. Same filters, paging and ?format=csv as laneta-server. */
export const GET = withRole(
  ADMIN_ROLES,
  async (req, auth) => {
    try {
      const params = new URL(req.url).searchParams;
      const result = await listEmailLogs(params);
      trackAdmin(auth, null, "admin_email_logs_viewed", { filters: queryFilters(req), format: (wantsCsv(params) ? "csv" : "json") });
      if (wantsCsv(params)) return csvResponse(emailLogsCsv(result.logs), csvFilename("email-logs"));
      return Response.json(result);
    } catch (error) {
      console.error("[admin/email/logs] failed:", error);
      return jsonError(500, "Failed to get email logs");
    }
  },
  { allowApiKey: true },
);
