import { reviewSocialClaim, validateSocialReview } from "@laneta/core/rewards";
import { jsonError } from "@/lib/http";
import { adminRewardsRoute, readBody, rewardsAudit, routeId } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/rewards/social-claims/:id { status: "verified" | "rejected" }
 * "verified" awards social_follow once per user and platform. 400 "Status must be verified or rejected" as in laneta-server.
 * Changed: 404 unknown id (was 500); status, award and audit in one transaction.
 */
export const PATCH = adminRewardsRoute("social-claims/:id", "Failed to review social claim", async (req, admin, ctx) => {
  const validation = validateSocialReview(await readBody(req));
  if (!validation.ok) return jsonError(400, validation.error);
  const result = await reviewSocialClaim(await routeId(ctx), validation.data.status, admin.id, rewardsAudit(req, admin));
  if (result.status === "not_found") return jsonError(404, "Claim not found");
  return Response.json({ success: true, data: result.claim });
});
