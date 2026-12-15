import { auditLogCsv, csvFilename, listAuditLog, wantsCsv } from "@laneta/core/admin";
import { ADMIN_ROLES, csvResponse } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/audit-log — admins. Same filters, paging and ?format=csv as
 * laneta-server. Rows without an admin (internal API key) get an "Internal" stand-in.
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      const params = new URL(req.url).searchParams;
      const result = await listAuditLog(params);
      if (wantsCsv(params)) return csvResponse(auditLogCsv(result.logs), csvFilename("audit-log"));
      return Response.json(result);
    } catch (error) {
      console.error("[admin/audit-log] failed:", error);
      return jsonError(500, "Failed to get audit log");
    }
  },
  { allowApiKey: true },
);
