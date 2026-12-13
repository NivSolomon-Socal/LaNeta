import { toggleAlerts } from "@laneta/core/profile";
import { getAnalytics } from "@/lib/analytics";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/user/alerts/toggle — flips the alerts preference and returns the
 * new value. The flip is one atomic statement, so quick double taps both count.
 *
 * Sends the PostHog event "alerts_toggled".
 */
export const POST = withAuth(
  async (_req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    try {
      const alerts = await toggleAlerts(auth.user.id);
      getAnalytics().track(auth.user.id, "alerts_toggled", { alerts_enabled: alerts });
      return Response.json({ success: true, alerts, message: alerts ? "Alerts enabled" : "Alerts disabled" });
    } catch (error) {
      console.error(`[user/alerts/toggle] failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to toggle alerts");
    }
  },
  { allowMissingUser: true },
);
