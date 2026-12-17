import { isCommentId, toggleLike } from "@laneta/core/comments";
import { withAuth } from "@/lib/auth";
import { commentEffects } from "@/lib/comment-effects";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/comments/:id/like — signed in. Likes the comment, or takes the
 * like back if the user already liked it: { success, data: { liked } }.
 *
 * Changed: 404 "Comment not found" for a missing or removed comment
 * (laneta-server answered 500, or counted a like on a removed comment), and
 * concurrent requests can't count one user's like twice.
 *
 * After the change: comment:liked (on a like) and PostHog "comment_liked" / "comment_unliked"
 * (and "comment_like_received" to the author), through commentEffects.
 */
export const POST = withAuth(async (_req, auth, ctx) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  const { id } = (await ctx.params) as { id: string };
  if (!isCommentId(id)) return jsonError(404, "Comment not found");

  try {
    const result = await toggleLike(id, auth.user.id, undefined, commentEffects);
    if (!result) return jsonError(404, "Comment not found");
    return Response.json({ success: true, data: result });
  } catch (error) {
    console.error(`[comments] like ${id} by ${auth.user.id} failed:`, error);
    return jsonError(500, "Failed to like comment");
  }
});
