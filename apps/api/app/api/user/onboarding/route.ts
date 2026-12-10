import { completeOnboarding, validateOnboarding } from "@laneta/core/onboarding";
import { payReferrerForOnboarding } from "@laneta/core/rewards";
import { formatUserResponse } from "@laneta/core/users";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/user/onboarding — saves the onboarding answers (now including a
 * required phone number) and marks onboarding complete. Statuses and response
 * shape match laneta-server: 404 user not found, 400 already completed,
 * 400 { error: "Validation failed", details } on bad input.
 *
 * Not ported yet: PostHog "onboarding_completed" (moves with analytics).
 */
export const POST = withAuth(
  async (req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");
    if (auth.user.onboardingCompleted) {
      // Repair: a referral applied after onboarding, or a payout that was missed, is paid (once) on a retry.
      await payReferrerForOnboarding(auth.user.id).catch((error) => console.error(`[user/onboarding] referral payout failed for ${auth.user.id}:`, error));
      return jsonError(400, "Onboarding already completed");
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonError(400, "Request body must be JSON");
    }

    const validation = validateOnboarding(body);
    if (!validation.ok) {
      return Response.json(
        { success: false, error: "Validation failed", details: validation.details },
        { status: 400 },
      );
    }

    try {
      const result = await completeOnboarding(auth.user.id, validation.data);
      // Another request finished onboarding between our check and the write.
      if (result.status === "already_completed") return jsonError(400, "Onboarding already completed");
      // The user was deleted between our check and the write.
      if (result.status === "not_found") return jsonError(404, "User not found");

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
