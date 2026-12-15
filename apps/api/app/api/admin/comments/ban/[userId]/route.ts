import { unbanFromComments } from "@laneta/core/comments-admin";
import { ADMIN_ROLES, adminActor } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { findPerson, getAnalytics, signedInUser, trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** DELETE /api/admin/comments/ban/:userId — admins. Succeeds even when the user has no ban, as in laneta-server. */
export const DELETE = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      const { userId } = await ctx.params;
      const targetId = typeof userId === "string" ? userId : "";
      await unbanFromComments(adminActor(req, auth), targetId);
      const target = await findPerson(targetId);
      const admin = signedInUser(auth);
      trackAdmin(auth, target, "admin_comment_user_unbanned", {});
      if (target) {
        getAnalytics().trackUser(target, "user_comment_unbanned", {
          unbanned_by_user_id: admin?.id ?? null,
          unbanned_by_email: admin?.email ?? null,
        });
      }
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/comments/ban/:userId] failed:", error);
      return jsonError(500, "Failed to unban user");
    }
  },
  { allowApiKey: true },
);
