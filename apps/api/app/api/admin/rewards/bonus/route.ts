import { awardBonusPoints, validateBonus } from "@laneta/core/rewards";
import { jsonError } from "@/lib/http";
import { adminRewardsRoute, readBody, rewardsAudit } from "@/lib/rewards-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/bonus { userId, points, description, idempotencyKey? } — a bonus PointTransaction.
 * 400 "userId and positive points are required" as in laneta-server; data { transaction, totalPoints, unlockedStations }, points as numbers.
 * Changed: 404 "User not found" for an unknown or deleted user (was 500, or a deleted account was credited); points rounded to 2 decimals.
 * The reason is required (400 "description is required"; laneta-server defaulted to "Admin bonus" and its admin app always sends one),
 * at most 10,000 points per bonus (was 1,000,000), and 10 writes a minute per admin (429).
 * Idempotent with the Idempotency-Key header (or `idempotencyKey` in the body): a repeat of the same bonus answers 200 with the
 * first one, header Idempotent-Replayed: true, and adds nothing; the same key with other points or another reason is 409.
 */
export const POST = adminRewardsRoute("bonus", "Failed to award bonus points", async (req, admin) => {
  const validation = validateBonus(await readBody(req), req.headers.get("idempotency-key"));
  if (!validation.ok) return jsonError(400, validation.error);
  const result = await awardBonusPoints(validation.data, admin.id, rewardsAudit(req, admin));
  if (result.status === "not_found") return jsonError(404, "User not found");
  if (result.status === "key_conflict") return jsonError(409, "Idempotency key was already used with different points or description");
  const { status, ...data } = result;
  return Response.json({ success: true, data }, status === "replayed" ? { headers: { "Idempotent-Replayed": "true" } } : undefined);
});
