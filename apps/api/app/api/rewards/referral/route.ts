import { getReferralStats, toPoints } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/rewards/referral — the user's referral code (created on first call), signups and points earned. */
export const GET = withAuth(async (_req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  try {
    const stats = await getReferralStats(auth.user.id);
    return Response.json({ success: true, data: { ...stats, pointsEarned: toPoints(stats.pointsEarned) } });
  } catch (error) {
    console.error(`[rewards/referral] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to load referral");
  }
});
