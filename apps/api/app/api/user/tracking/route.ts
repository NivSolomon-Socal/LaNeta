import { saveTracking, validateTracking } from "@laneta/core/profile";
import { creditPendingGeniusConversions } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError, readJson, validationError } from "@/lib/http";

export const dynamic = "force-dynamic";

const PENDING_ATTEMPTS = 3;

/**
 * Credits Genius postbacks that arrived before the user had a click id. Tries up to
 * 3 times (a transient database or lock error); returns false when it still fails.
 * Nothing is lost then: the conversions stay pending, and the caller answers 500 so
 * the client sends the request again, which replays them ("Tracking already set"
 * runs the same replay).
 */
async function creditPendingConversions(userId: string, clickId?: string | null): Promise<boolean> {
  for (let attempt = 1; attempt <= PENDING_ATTEMPTS; attempt++) {
    try {
      const credited = await creditPendingGeniusConversions(userId, undefined, clickId);
      if (credited.length > 0) console.info(`[user/tracking] user ${userId}: credited pending Genius conversions ${credited.join(", ")}`);
      return true;
    } catch (error) {
      console.error(`[user/tracking] pending Genius conversions for user ${userId} failed (attempt ${attempt}/${PENDING_ATTEMPTS}):`, error);
      if (attempt < PENDING_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
  return false;
}

/**
 * PATCH /api/user/tracking — first-touch affiliate attribution. Saves clickId,
 * network and area (stored as referredBy), each only while it's still empty.
 *
 * Not ported yet:
 * - PostHog "affiliate_tracking_saved" (moves with analytics).
 * - The organic click fallback (laneta-server middleware/clerkAuth.js →
 *   services/affiliate/clickFallback.js): on any authenticated request from a user
 *   older than 30s with no clickId and no network, it fetched a billable click from
 *   ORGANIC_URL and saved it. Deferred; tracked in MIGRATION.md.
 */
export const PATCH = withAuth(
  async (req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    // laneta-server answered 401 "Not authenticated" when the user row was missing.
    if (auth.kind === "pending") return jsonError(401, "Not authenticated");

    const parsed = await readJson(req);
    if (!parsed.ok) return jsonError(400, "Request body must be JSON");

    const validation = validateTracking(parsed.body);
    if (!validation.ok) return validationError(validation.details);

    if (auth.user.clickId && auth.user.network) {
      // The click id is already known here (and never changes once set): one query when nothing is pending.
      if (!(await creditPendingConversions(auth.user.id, auth.user.clickId))) return jsonError(500, "Failed to credit pending conversions");
      return Response.json({ success: true, message: "Tracking already set" });
    }

    try {
      if (!(await saveTracking(auth.user.id, validation.data))) return jsonError(401, "Not authenticated");
      if (!(await creditPendingConversions(auth.user.id))) return jsonError(500, "Failed to credit pending conversions");
      return Response.json({ success: true });
    } catch (error) {
      console.error(`[user/tracking] failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to save tracking");
    }
  },
  { allowMissingUser: true },
);
