import { toggleAlerts } from "@laneta/core/profile";
import { identifyUser } from "@laneta/analytics";
import { getAnalytics } from "@/lib/analytics";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/user/alerts/toggle — flips the alerts preference and returns the
 * new value. The flip is one atomic statement, so quick double taps both count.
 *
 * Sends the PostHog event "alerts_toggled" (old and new value).
 */
export const POST = withAuth(
  async (_req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    try {
      const alerts = await toggleAlerts(auth.user.id);
      const analytics = getAnalytics();
      analytics.trackUser(auth.user, "alerts_toggled", {
        alerts_enabled_from: auth.user.preferences?.alerts ?? !alerts,
        alerts_enabled_to: alerts,
        source: "settings",
      });
      identifyUser(analytics, { ...auth.user, preferences: { alerts } });
      return Response.json({ success: true, alerts, message: alerts ? "Alerts enabled" : "Alerts disabled" });
    } catch (error) {
      console.error(`[user/alerts/toggle] failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to toggle alerts");
    }
  },
  { allowMissingUser: true },
);
