import { setCommentStatus } from "@laneta/core/comments-admin";
import { ADMIN_ROLES, adminActor, readJson, routeId } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { excerpt } from "@laneta/analytics";
import { prisma } from "@laneta/db";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/comments/:id/status { status: "active" | "removed" } — admins.
 * Replies under a removed comment stay. Changed: an unknown comment is a 404 (was a 500).
 */
export const PATCH = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      const body = (await readJson(req)) as { status?: unknown } | null;
      const status = body?.status;
      if (status !== "active" && status !== "removed") return jsonError(400, "Invalid status");

      const label = auth.kind === "user" ? auth.user.email : "internal";
      const commentId = await routeId(ctx);
      const before = await prisma.comment.findUnique({
        where: { id: commentId },
        select: { status: true, content: true, userId: true, user: { select: { email: true } } },
      }).catch(() => null);
      if (!(await setCommentStatus(adminActor(req, auth), commentId, status, label))) {
        return jsonError(404, "Comment not found");
      }
      // PostHog "admin_comment_status_changed": the comment, its author, old and new status.
      trackAdmin(auth, before ? { id: before.userId, email: before.user.email } : null, "admin_comment_status_changed", {
        comment_id: commentId,
        comment_author_id: before?.userId ?? null,
        comment_author_email: before?.user.email ?? null,
        comment_excerpt: excerpt(before?.content),
        status_from: before?.status ?? null,
        status_to: status,
      });
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/comments/:id/status] failed:", error);
      return jsonError(500, "Failed to update comment status");
    }
  },
  { allowApiKey: true },
);
