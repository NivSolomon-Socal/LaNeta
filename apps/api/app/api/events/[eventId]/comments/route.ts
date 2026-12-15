import { listEventComments, parsePageQuery, parseSort } from "@laneta/core/comments";
import { jsonError } from "@/lib/http";
import { trackView } from "@/lib/analytics";
import { afterView } from "@/lib/viewer";

export const dynamic = "force-dynamic";

/**
 * GET /api/events/:eventId/comments?cursor&limit&sort — public.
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
    const data = await listEventComments(eventId, { ...page.data, sort: parseSort(params) });
    // PostHog "comment_thread_viewed" (signed-in viewers only), once per page every 10 minutes.
    return afterView(req, Response.json({ success: true, data }), (viewer) =>
      trackView(viewer, "comment_thread_viewed", `${eventId}:${page.data.cursor ?? "first"}`, {
        event_id: eventId,
        comments_count: data.comments.length,
        page: page.data.cursor ? null : 1,
      }),
    );
  } catch (error) {
    console.error(`[comments] list failed for event ${eventId}:`, error);
    return jsonError(500, "Failed to load comments");
  }
}
