import { deleteComment, getComment, isCommentId } from "@laneta/core/comments";
import { withAuth } from "@/lib/auth";
import { commentEffects } from "@/lib/comment-effects";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const NOT_FOUND = "Comment not found";

/**
 * GET /api/comments/:id — public (the shareable comment page). The comment
 * with its first 5 active replies; 404 if it doesn't exist, was removed or is flagged
 * for review (laneta-server still showed flagged ones); moderationNote is no
 * longer in the response.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  if (!isCommentId(id)) return jsonError(404, NOT_FOUND);
  try {
    const comment = await getComment(id);
    if (!comment) return jsonError(404, NOT_FOUND);
    return Response.json({ success: true, data: comment });
  } catch (error) {
    console.error(`[comments] get ${id} failed:`, error);
    return jsonError(500, "Failed to load comment");
  }
}

/**
 * DELETE /api/comments/:id — signed in. The author, an admin or a superadmin
 * marks the comment removed (403 "Not authorized" for anyone else). Its
 * replies stay. { success: true }.
 *
 * Changed: deleting an already removed reply no longer lowers its parent's
 * reply count again.
 *
 * After removing it: comment:deleted and PostHog "comment_deleted", through
 * commentEffects (wired later; no-op until then).
 */
export const DELETE = withAuth(async (_req, auth, ctx) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  const { id } = (await ctx.params) as { id: string };
  if (!isCommentId(id)) return jsonError(404, NOT_FOUND);

  try {
    const result = await deleteComment(id, auth.user, undefined, commentEffects);
    if (!result.ok) return result.reason === "not_found" ? jsonError(404, NOT_FOUND) : jsonError(403, "Not authorized");
    return Response.json({ success: true });
  } catch (error) {
    console.error(`[comments] delete ${id} by ${auth.user.id} failed:`, error);
    return jsonError(500, "Failed to delete comment");
  }
});
