import { awardBonusPoints, validateBonus } from "@laneta/core/rewards";
import { jsonError } from "@/lib/http";
import { adminRewardsRoute, readBody, rewardsAudit } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/bonus { userId, points, description? } — a bonus PointTransaction (default description "Admin bonus").
 * 400 "userId and positive points are required" as in laneta-server; data { transaction, totalPoints, unlockedStations }, points as numbers.
 * Changed: 404 "User not found" for an unknown or deleted user (was 500, or a deleted account was credited); points rounded to 2 decimals, at most 1,000,000.
 */
export const POST = adminRewardsRoute("bonus", "Failed to award bonus points", async (req, admin) => {
  const validation = validateBonus(await readBody(req));
  if (!validation.ok) return jsonError(400, validation.error);
  const result = await awardBonusPoints(validation.data, admin.id, rewardsAudit(req, admin));
  if (result.status === "not_found") return jsonError(404, "User not found");
  const { status: _status, ...data } = result;
  return Response.json({ success: true, data });
});
