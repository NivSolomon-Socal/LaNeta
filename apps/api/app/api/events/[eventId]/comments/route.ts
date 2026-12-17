import { listEventComments, parsePageQuery, parseSort } from "@laneta/core/comments";
import { optionalUserId } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/events/:eventId/comments?cursor&limit&sort — public; with a session,
 * each comment and reply also says `isLiked` (false without one).
 * Active top-level comments for an event, newest first (sort=top: most liked
 * first), each with its first 3 active replies. Cursor pagination: up to 50 a
 * page, 20 by default. Same response as laneta-server:
 * { success, data: { comments, hasMore, nextCursor } }.
 *
 * Changed: an invalid limit becomes 20 (laneta-server passed NaN to the
 * database), a cursor that isn't a comment id is a 400, the next page is
 * found from the cursor comment's values, so removing it meanwhile doesn't
 * drop a comment, and moderationNote is no longer in the response.
 */
export async function GET(req: Request, ctx: { params: Promise<{ eventId: string }> }): Promise<Response> {
  const { eventId } = await ctx.params;
  const params = new URL(req.url).searchParams;
  const page = parsePageQuery(params);
  if (!page.ok) return jsonError(400, page.error);

  try {
    const data = await listEventComments(eventId, { ...page.data, sort: parseSort(params), viewerId: await optionalUserId(req) });
    return Response.json({ success: true, data });
  } catch (error) {
    console.error(`[comments] list failed for event ${eventId}:`, error);
    return jsonError(500, "Failed to load comments");
  }
}
