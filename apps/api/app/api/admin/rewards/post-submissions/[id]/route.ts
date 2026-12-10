import { reviewPostSubmission, validatePostReview } from "@laneta/core/rewards";
import { jsonError } from "@/lib/http";
import { adminRewardsRoute, readBody, rewardsAudit, routeId } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/rewards/post-submissions/:id { status: "approved" | "rejected", adminNotes? }
 * "approved" awards upload_post once per user. 400 "Status must be approved or rejected", 404 "Submission not found",
 * 409 "Submission already <status>", as in laneta-server. Changed: two reviews at once can't both succeed.
 * Not ported yet: the rewards:post_submission_reviewed socket event to the user (worker).
 */
export const PATCH = adminRewardsRoute("post-submissions/:id", "Failed to review post submission", async (req, admin, ctx) => {
  const validation = validatePostReview(await readBody(req));
  if (!validation.ok) return jsonError(400, validation.error);
  const result = await reviewPostSubmission(await routeId(ctx), validation.data, admin.id, rewardsAudit(req, admin));
  if (result.status === "not_found") return jsonError(404, "Submission not found");
  if (result.status === "already_reviewed") return jsonError(409, `Submission already ${result.current}`);
  return Response.json({ success: true, data: result.submission });
});
