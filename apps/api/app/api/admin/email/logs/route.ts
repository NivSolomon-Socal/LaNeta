import { csvFilename, emailLogsCsv, listEmailLogs, wantsCsv } from "@laneta/core/admin";
import { ADMIN_ROLES, csvResponse } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/admin/email/logs — admins. Same filters, paging and ?format=csv as laneta-server. */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      const params = new URL(req.url).searchParams;
      const result = await listEmailLogs(params);
      if (wantsCsv(params)) return csvResponse(emailLogsCsv(result.logs), csvFilename("email-logs"));
      return Response.json(result);
    } catch (error) {
      console.error("[admin/email/logs] failed:", error);
      return jsonError(500, "Failed to get email logs");
    }
  },
  { allowApiKey: true },
);
