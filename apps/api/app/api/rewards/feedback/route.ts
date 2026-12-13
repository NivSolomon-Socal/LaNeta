import { awardPoints, toPoints, validateFeedback } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/rewards/feedback { text, rating? } — awards the feedback task once.
 * The first submission's text and rating are kept in the award's metadata (as
 * in laneta-server); later ones answer { pointsAwarded: false, points: 0 }.
 * Changed: rating must be a whole number 1-5 when sent.
 */
export const POST = withAuth(async (req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const validation = validateFeedback(body);
  if (!validation.ok) return jsonError(400, validation.error);

  try {
    const { text, rating } = validation.data;
    const result = await awardPoints({
      userId: auth.user.id,
      taskType: "feedback",
      dedupKey: `feedback:${auth.user.id}`,
      metadata: { text, rating },
      description: "Submitted feedback",
    });
    if (!result) {
      console.info(`[rewards/feedback] user ${auth.user.id}: feedback received, no points (already awarded or task inactive)`);
      return Response.json({ success: true, data: { pointsAwarded: false, points: 0 } });
    }
    return Response.json({
      success: true,
      data: { pointsAwarded: true, points: toPoints(result.transaction.points), totalPoints: toPoints(result.totalPoints) },
    });
  } catch (error) {
    console.error(`[rewards/feedback] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to submit feedback");
  }
});
