import { emitOrderUpdated, rejectClaim } from "@laneta/core/tremendous";
import { jsonError } from "@/lib/http";
import { adminRoute, claimId, readOptionalJson } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/rewards/claims/:id/reject — rejects a claim `{ reason? }`
 * (default "Admin rejection"): rejects the pending approval at Tremendous
 * (best effort), cancels the order and hands the station back to the player as
 * `available` with the reason, so they can claim again. Same access, limit and
 * switch as approve-claim. 404 unknown claim, 400 unless the claim is
 * `claimed` and its order is `pending_approval` or `delivery_failed`.
 * Responds `{ success, data: { userStation, tremendousOrderId } }`.
 *
 * Changed from laneta-server: a station that isn't `claimed` is refused (a
 * fulfilled one used to be flipped back to available), and a failed delivery
 * can be rejected. Points are not touched, as before.
 * Audit row `rewards.claim.reject` (reason, order id); `tremendous:order:updated`
 * `{ userStationId, tremendousOrderId, status: "rejected" }` to the admin room, as
 * laneta-server sent it. Not ported yet: the player socket event.
 */
export const POST = adminRoute("admin/rewards/reject", { sensitive: true, requiresEnabled: true }, async ({ req, adminId, params, audit }) => {
  const body = await readOptionalJson(req);
  if (!body) return jsonError(400, "Invalid JSON");
  const reason = typeof body.reason === "string" ? body.reason : "";
  const result = await rejectClaim(claimId(params), adminId, reason);
  emitOrderUpdated({ userStationId: claimId(params), tremendousOrderId: result.tremendousOrderId, status: "rejected" });
  await audit({
    action: "rewards.claim.reject",
    targetId: claimId(params),
    targetType: "UserStation",
    details: { reason: reason || "Admin rejection", tremendousOrderId: result.tremendousOrderId },
  });
  // Points as a JSON number, like the player routes (rewards' formatClaim, #32; kept inline so this builds on main).
  const { userStation } = result;
  const station = { ...userStation.station, pointsRequired: Number(userStation.station.pointsRequired.toFixed(2)) };
  return Response.json({ success: true, data: { userStation: { ...userStation, station }, tremendousOrderId: result.tremendousOrderId } });
});
