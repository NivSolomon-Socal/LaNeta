import { getLatestPostSubmission, submitPost, validatePostSubmission } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/rewards/upload-post — the user's most recent post submission, or null. */
export const GET = withAuth(async (_req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  try {
    return Response.json({ success: true, data: await getLatestPostSubmission(auth.user.id) });
  } catch (error) {
    console.error(`[rewards/upload-post] GET failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to load post submission");
  }
});

/**
 * POST /api/rewards/upload-post { instagramUrl?, facebookUrl?, tiktokUrl?,
 * twitterUrl?, youtubeUrl? } — submits post URLs for admin review (points are
 * awarded on approval). 200 { data: submission }; 400 "Invalid URL for <field>"
 * / "At least one social network URL is required"; 409 "Submission pending
 * review" or "Already approved" with { data: existing }, as in laneta-server.
 *
 * Changed: each URL at most 2048 characters; two requests at the same moment
 * can't both create a submission.
 */
export const POST = withAuth(async (req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const validation = validatePostSubmission(body);
  if (!validation.ok) return jsonError(400, validation.error);

  try {
    const result = await submitPost(auth.user.id, validation.data);
    if (result.status === "exists") {
      const error = result.existingStatus === "approved" ? "Already approved" : "Submission pending review";
      return Response.json({ success: false, error, data: result.submission }, { status: 409 });
    }
    console.info(`[rewards/upload-post] submission ${result.submission.id} created by user ${auth.user.id}`);
    return Response.json({ success: true, data: result.submission });
  } catch (error) {
    console.error(`[rewards/upload-post] POST failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to submit post");
  }
});
