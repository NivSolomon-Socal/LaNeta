import { claimStation, formatClaim } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { RATE_LIMITS, withUserRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/rewards/stations/:id/claim — claims an unlocked station
 * (available → claimed); an admin approves and pays it later.
 * 400 "Station not unlocked yet" / "Station already <status>" as in laneta-server,
 * and 400 "Station not available" for a deactivated station (new).
 * Changed: unexpected errors are 500 with a generic message (laneta-server sent
 * every error as 400 with its raw message). Two parallel claims can't both succeed.
 *
 * Rate limited to 2 per hour per user (laneta-server's strictRateLimit): each
 * claim creates an admin task to fulfill.
 */
export const POST = withAuth(withUserRateLimit(RATE_LIMITS.strict, async (_req, auth, ctx) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  const { id } = await ctx.params;
  if (typeof id !== "string") return jsonError(400, "Station not unlocked yet");

  try {
    const result = await claimStation(auth.user.id, id);
    if (result.status === "not_unlocked") return jsonError(400, "Station not unlocked yet");
    if (result.status === "not_available") return jsonError(400, "Station not available");
    if (result.status === "already") return jsonError(400, `Station already ${result.current}`);
    return Response.json({ success: true, data: formatClaim(result.userStation) });
  } catch (error) {
    console.error(`[rewards/stations/claim] failed for user ${auth.user.id}, station ${id}:`, error);
    return jsonError(500, "Failed to claim station");
  }
}));
