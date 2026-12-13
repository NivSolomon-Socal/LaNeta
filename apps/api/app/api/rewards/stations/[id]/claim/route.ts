import { claimStation, formatClaim } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/rewards/stations/:id/claim — claims an unlocked station
 * (available → claimed); an admin approves and pays it later.
 * 400 "Station not unlocked yet" / "Station already <status>" as in laneta-server,
 * and 400 "Station not available" for a deactivated station (new).
 * Changed: unexpected errors are 500 with a generic message (laneta-server sent
 * every error as 400 with its raw message). Two parallel claims can't both succeed.
 *
 * Rate limit: 2 claim attempts per hour (laneta-server's strictRateLimit),
 * counted per user instead of per IP, so people sharing a carrier IP don't use
 * up each other's claims. Every signed-in attempt counts, as before.
 */
export const POST = withAuth(async (req, auth, ctx) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");
  const { blocked, headers } = await checkRateLimit(req, RATE_LIMITS.strict, `user:${auth.user.id}`);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  return withHeaders(await claim(auth.user.id, id), headers);
});

async function claim(userId: string, id: unknown): Promise<Response> {
  if (typeof id !== "string") return jsonError(400, "Station not unlocked yet");
  try {
    const result = await claimStation(userId, id);
    if (result.status === "not_unlocked") return jsonError(400, "Station not unlocked yet");
    if (result.status === "not_available") return jsonError(400, "Station not available");
    if (result.status === "already") return jsonError(400, `Station already ${result.current}`);
    return Response.json({ success: true, data: formatClaim(result.userStation) });
  } catch (error) {
    console.error(`[rewards/stations/claim] failed for user ${userId}, station ${id}:`, error);
    return jsonError(500, "Failed to claim station");
  }
}
