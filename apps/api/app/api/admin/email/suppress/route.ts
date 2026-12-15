import { suppressDeadUsers } from "@laneta/core/admin";
import { ADMIN_ROLES, adminActor } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/admin/email/suppress — admins. Turns alerts off for dead users; { success, suppressed }. */
export const POST = withRole(
  ADMIN_ROLES,
  async (req, auth) => {
    try {
      const suppressed = await suppressDeadUsers(adminActor(req, auth));
      return Response.json({ success: true, suppressed });
    } catch (error) {
      console.error("[admin/email/suppress] failed:", error);
      return jsonError(500, "Failed to run suppression");
    }
  },
  { allowApiKey: true },
);
