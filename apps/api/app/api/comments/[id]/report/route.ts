import { isCommentId, reportComment, validateReport } from "@laneta/core/comments";
import { withAuth } from "@/lib/auth";
import { commentEffects } from "@/lib/comment-effects";
import { jsonError, readJson } from "@/lib/http";
import { getAnalytics } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/**
 * POST /api/comments/:id/report — signed in. Body: { reason, details? }, with
 * reason one of spam, harassment, hate_speech, misinformation, other; details
 * are cut to 300 characters. One report per user per comment (409 after
 * that). At 3 reports the comment is flagged. { success: true }.
 *
 * Changed: 404 "Comment not found" for a missing or removed comment
 * (laneta-server answered 500, or flagged a removed comment).
 *
 * After a new report: PostHog "comment_reported" (the comment, its author and the reason),
 * through commentEffects; a refused one sends "comment_report_failed" with the reason.
 */
export const POST = withAuth(async (req, auth, ctx) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  const { id } = (await ctx.params) as { id: string };

  const parsed = await readJson(req);
  const validation = validateReport(parsed.ok ? parsed.body : undefined);
  if (!validation.ok) return jsonError(400, validation.error);
  if (!isCommentId(id)) return jsonError(404, "Comment not found");

  try {
    const result = await reportComment(id, auth.user.id, validation.data, undefined, commentEffects);
    if (result.ok) return Response.json({ success: true });
    getAnalytics().trackUser(auth.user, "comment_report_failed", { comment_id: id, reason: result.reason });
    return result.reason === "not_found"
      ? jsonError(404, "Comment not found")
      : jsonError(409, "You have already reported this comment");
  } catch (error) {
    console.error(`[comments] report ${id} by ${auth.user.id} failed:`, error);
    return jsonError(500, "Failed to report comment");
  }
});
