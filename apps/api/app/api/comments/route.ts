import { createComment, validateCreateComment } from "@laneta/core/comments";
import { withAuth } from "@/lib/auth";
import { commentEffects } from "@/lib/comment-effects";
import { jsonError, readJson } from "@/lib/http";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// laneta-server's commentRateLimit message, which the client shows as-is.
const COMMENT_LIMIT_ERROR = "Comment limit reached. You can post up to 10 comments per hour.";

const CREATE_ERRORS = {
  banned: [403, "You are banned from commenting"],
  parent_not_found: [404, "Parent comment not found"],
  reply_to_reply: [400, "Cannot reply to a reply"],
  filtered: [400, "Your comment contains inappropriate content. Please revise."],
} as const;

/**
 * POST /api/comments — signed in. Body: { eventId, content, parentId?,
 * eventName?, eventLeague?, eventDate? }. Posts a top-level comment, or a
 * reply when parentId is set (one level deep). 201 { success, data: comment }.
 *
 * Checks: auth, body, the comment rate limit (10 an hour per user), comment
 * ban, parent, banned words (laneta-server counted an invalid body against the limit). Same status codes and
 * error strings as laneta-server.
 *
 * Changed: an invalid body no longer uses up one of the 10 posts an hour; while Redis is down the rate limit counts per instance instead of
 * switching off (the 429 also carries retryAfter and a Retry-After header);
 * a parentId that isn't a string is a 400 (was a database 500); banned words match whole words (or a `*` prefix) instead of
 * any substring; eventId longer than 128 characters is a 400 (was a database
 * 500); a reply takes its parent's event fields; moderationNote is no longer
 * in the response.
 *
 * After posting: AI moderation job, +points, comment:new, PostHog
 * "comment_posted", through commentEffects (wired later; no-op until then).
 */
export const POST = withAuth(async (req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");

  const parsed = await readJson(req);
  const validation = validateCreateComment(parsed.ok ? parsed.body : undefined);
  if (!validation.ok) return jsonError(400, validation.error);

  const { blocked, headers } = await checkRateLimit(req, RATE_LIMITS.comment, `user:${auth.user.id}`);
  if (blocked) {
    const { retryAfter } = (await blocked.json()) as { retryAfter?: number };
    return Response.json({ success: false, error: COMMENT_LIMIT_ERROR, retryAfter }, { status: 429, headers: blocked.headers });
  }

  try {
    const result = await createComment(auth.user.id, validation.data, undefined, commentEffects);
    if (!result.ok) {
      const [status, error] = CREATE_ERRORS[result.reason];
      return withHeaders(jsonError(status, error), headers);
    }
    return withHeaders(Response.json({ success: true, data: result.comment }, { status: 201 }), headers);
  } catch (error) {
    console.error(`[comments] create failed for user ${auth.user.id}:`, error);
    return withHeaders(jsonError(500, "Failed to post comment"), headers);
  }
});
