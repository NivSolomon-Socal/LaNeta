import { removeBannedWord } from "@laneta/core/comments-admin";
import { ADMIN_ROLES, adminActor, routeId } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** DELETE /api/admin/banned-words/:id — admins. Changed: an unknown id is a 404 (was a 500); audited. */
export const DELETE = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      if (!(await removeBannedWord(adminActor(req, auth), await routeId(ctx)))) return jsonError(404, "Banned word not found");
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/banned-words/:id] failed:", error);
      return jsonError(500, "Failed to delete banned word");
    }
  },
  { allowApiKey: true },
);
