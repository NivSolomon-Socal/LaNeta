import { unbanFromComments } from "@laneta/core/comments-admin";
import { ADMIN_ROLES, adminActor } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** DELETE /api/admin/comments/ban/:userId — admins. Succeeds even when the user has no ban, as in laneta-server. */
export const DELETE = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      const { userId } = await ctx.params;
      await unbanFromComments(adminActor(req, auth), typeof userId === "string" ? userId : "");
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/comments/ban/:userId] failed:", error);
      return jsonError(500, "Failed to unban user");
    }
  },
  { allowApiKey: true },
);
