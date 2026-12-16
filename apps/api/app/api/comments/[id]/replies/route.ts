import { isCommentId, listReplies, parsePageQuery } from "@laneta/core/comments";
import { optionalUserId } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/comments/:id/replies?cursor&limit — public ("load more replies").
 * Active replies, oldest first, each with `isLiked` for the signed-in user (false without a session); up to 50 a page, 20 by default.
 * { success, data: { replies, hasMore, nextCursor } }.
 *
 * Changed: 404 "Comment not found" when the parent doesn't exist or was
 * removed (laneta-server returned an empty list); an invalid limit becomes 20
 * and a cursor that isn't a comment id is a 400; pages stay right when the
 * cursor reply is removed meanwhile; moderationNote is no longer returned.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const page = parsePageQuery(new URL(req.url).searchParams);
  if (!page.ok) return jsonError(400, page.error);
  if (!isCommentId(id)) return jsonError(404, "Comment not found");

  try {
    const data = await listReplies(id, { ...page.data, viewerId: await optionalUserId(req) });
    if (!data) return jsonError(404, "Comment not found");
    return Response.json({ success: true, data });
  } catch (error) {
    console.error(`[comments] replies for ${id} failed:`, error);
    return jsonError(500, "Failed to load replies");
  }
}
