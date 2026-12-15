import { saveTracking, validateTracking } from "@laneta/core/profile";
import { getAnalytics } from "@/lib/analytics";
import { withAuth } from "@/lib/auth";
import { jsonError, readJson, validationError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/user/tracking — first-touch affiliate attribution. Saves clickId,
 * network and area (stored as referredBy), each only while it's still empty.
 *
 * Sends the PostHog event "affiliate_tracking_saved", or "affiliate_tracking_ignored" when the
 * user already had a different click id or network (first touch wins).
 *
 * Not ported yet: the organic click fallback (laneta-server middleware/clerkAuth.js →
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
      getAnalytics().trackUser(auth.user, "affiliate_tracking_ignored", {
        click_id_existing: auth.user.clickId,
        click_id_new: validation.data.clickId ?? null,
        network_existing: auth.user.network,
        network_new: validation.data.network ?? null,
      });
      return Response.json({ success: true, message: "Tracking already set" });
    }

    try {
      if (!(await saveTracking(auth.user.id, validation.data))) return jsonError(401, "Not authenticated");
      // First touch wins (saveTracking keeps values already set): say which one happened.
      const { clickId, network, area } = validation.data;
      const before = auth.user;
      const kept = (before.clickId && clickId && before.clickId !== clickId) || (before.network && network && before.network !== network);
      if (kept) {
        getAnalytics().trackUser(before, "affiliate_tracking_ignored", {
          click_id_existing: before.clickId ?? null,
          click_id_new: clickId ?? null,
          network_existing: before.network ?? null,
          network_new: network ?? null,
        });
      } else {
        getAnalytics().trackUser(before, "affiliate_tracking_saved", {
          click_id: clickId ?? null,
          network: network ?? null,
          area: area ?? null,
        });
      }
      return Response.json({ success: true });
    } catch (error) {
      console.error(`[user/tracking] failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to save tracking");
    }
  },
  { allowMissingUser: true },
);
