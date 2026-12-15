import { completeOnboarding, validateOnboarding } from "@laneta/core/onboarding";
import { formatUserResponse } from "@laneta/core/users";
import { identifyUser } from "@laneta/analytics";
import { getAnalytics } from "@/lib/analytics";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/user/onboarding — saves the onboarding answers (now including a
 * required phone number) and marks onboarding complete. Statuses and response
 * shape match laneta-server: 404 user not found, 400 already completed,
 * 400 { error: "Validation failed", details } on bad input.
 *
 * PostHog: "onboarding_completed" (every answer) or "onboarding_failed" with the reason.
 */
export const POST = withAuth(
  async (req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");
    const analytics = getAnalytics();
    const user = auth.user;
    const failed = (reason: "already_completed" | "validation" | "not_found", details: string | null = null) =>
      analytics.trackUser(user, "onboarding_failed", { reason, details });
    if (auth.user.onboardingCompleted) {
      failed("already_completed");
      return jsonError(400, "Onboarding already completed");
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      failed("validation", "Request body must be JSON");
      return jsonError(400, "Request body must be JSON");
    }

    const validation = validateOnboarding(body);
    if (!validation.ok) {
      failed("validation", validation.details.join("; "));
      return Response.json(
        { success: false, error: "Validation failed", details: validation.details },
        { status: 400 },
      );
    }

    try {
      const result = await completeOnboarding(auth.user.id, validation.data);
      // Another request finished onboarding between our check and the write.
      if (result.status === "already_completed") {
        failed("already_completed");
        return jsonError(400, "Onboarding already completed");
      }
      // The user was deleted between our check and the write.
      if (result.status === "not_found") {
        failed("not_found");
        return jsonError(404, "User not found");
      }

      const done = result.user;
      analytics.trackUser({ ...user, onboardingCompleted: true }, "onboarding_completed", {
        amount_to_bet: validation.data.amountToBet,
        time_to_spend_minutes: validation.data.timeToSpendMinutes,
        alerts_enabled: validation.data.alerts,
        existing_accounts: validation.data.existingAccounts ?? [],
        time_zone: done.timeZone ?? null,
        phone_set: Boolean(done.phoneNumber),
        minutes_since_signup: Math.round((Date.now() - new Date(user.createdAt).getTime()) / 60_000),
      });
      identifyUser(analytics, done);
      return Response.json({
        success: true,
        message: "Onboarding completed successfully",
        user: formatUserResponse(result.user),
      });
    } catch (error) {
      console.error(`[user/onboarding] failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to complete onboarding");
    }
  },
  // A signed-in user whose row doesn't exist yet gets laneta-server's 404, not 401.
  { allowMissingUser: true },
);
