import { saveTracking, validateTracking } from "@laneta/core/profile";
import { withAuth } from "@/lib/auth";
import { jsonError, readJson, validationError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/user/tracking — first-touch affiliate attribution. Saves clickId and
 * network together, only while the user has neither (one partner, never two mixed),
 * and area (stored as referredBy) only while it's empty. laneta-server answered
 * "Tracking already set" only when both were set and filled the other one.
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

    if (auth.user.clickId || auth.user.network) {
      return Response.json({ success: true, message: "Tracking already set" });
    }

    try {
      if (!(await saveTracking(auth.user.id, validation.data))) return jsonError(401, "Not authenticated");
      return Response.json({ success: true });
    } catch (error) {
      console.error(`[user/tracking] failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to save tracking");
    }
  },
  { allowMissingUser: true, allowIncomplete: true },
);
