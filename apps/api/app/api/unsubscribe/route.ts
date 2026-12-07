import { unsubscribeWithToken } from "@laneta/core/email";
import { withErrors } from "@/lib/errors";
import { jsonError, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/unsubscribe: public (no Clerk), for the signed links in our emails.
 * Body `{ uid, token }`; the token is laneta-server's HMAC of the user id, so links
 * in emails it sent keep working. Turns off alerts, sportsAlerts, weeklyDigest and
 * promotions. 200 `{ success: true }`; 400 missing fields, 403 "Invalid token",
 * 404 "User not found" (also for a deleted user). The proxy's per-IP limit applies.
 *
 * Without UNSUBSCRIBE_SECRET the token check throws: withErrors reports it and
 * answers 500, so no token is accepted.
 */
export const POST = withErrors(async (req) => {
  const parsed = await readJson(req);
  if (!parsed.ok) return jsonError(400, "Request body must be JSON");

  const { uid, token } = (parsed.body ?? {}) as { uid?: unknown; token?: unknown };
  if (typeof uid !== "string" || !uid || typeof token !== "string" || !token) {
    return jsonError(400, "Missing uid or token");
  }

  const result = await unsubscribeWithToken(uid, token);
  if (result.status === "invalid_token") return jsonError(403, "Invalid token");
  if (result.status === "not_found") return jsonError(404, "User not found");
  return Response.json({ success: true });
}, "unsubscribe");
