import { applyReferral, validateReferralBody } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { currentClerkUser } from "@/lib/clerk";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const REFERRAL_MISMATCH = "Referral code does not match the one used at signup";
const REFERRAL_EXPIRED = "Referral code can only be applied by a new account";

/**
 * POST /api/rewards/apply-referral { code } — the signed-in (new) user applies
 * a referral code, once. Same responses as laneta-server: 200 { processed },
 * 200 { alreadyProcessed }, 400 "Referral code is required",
 * 400 "Invalid or self-referral code".
 *
 * New: 400 "Referral code does not match the one used at signup" when signup
 * stored another user's real code in referredBy and this code differs.
 * 400 "Referral code can only be applied by a new account" more than 7 days after
 * the account was created (REFERRAL_WINDOW_MS): an established account applying a
 * code would pay the referrer for nothing. The account's age is Clerk's sign-up time,
 * as in the client's apply-referral route; the database row's createdAt only when Clerk
 * no longer has the user (a row re-linked to a new Clerk sign-up keeps its old date).
 * 503 when Clerk can't be reached: the code is kept and sent again later.
 *
 * Changed: the referral is recorded (and the referrer's signupCount counted)
 * even while the referral task is inactive; codes match case-insensitively.
 * The referrer is paid when this user completes onboarding (at once if they
 * already have), at most 20 times in 24 hours (REFERRAL_DAILY_CAP), not when the
 * code is applied. The Clerk webhook also applies the code saved at signup
 * (applySignupReferral); whichever comes second answers alreadyProcessed.
 * Not ported yet: socket and PostHog events.
 */
export const POST = withAuth(async (req, auth) => {
  if (auth.kind !== "user") return jsonError(401, "Unauthorized - user not found");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const validation = validateReferralBody(body);
  if (!validation.ok) return jsonError(400, validation.error);

  let accountCreatedAt: number | Date;
  try {
    accountCreatedAt = (await currentClerkUser(auth.clerkId))?.createdAt ?? auth.user.createdAt;
  } catch (error) {
    console.error(`[rewards/apply-referral] Clerk lookup failed for user ${auth.user.id}:`, error);
    return jsonError(503, "Could not check the account; try again later");
  }

  try {
    const result = await applyReferral(auth.user.id, validation.data.code, undefined, { accountCreatedAt });
    if (result.status === "invalid") return jsonError(400, "Invalid or self-referral code");
    if (result.status === "mismatch") return jsonError(400, REFERRAL_MISMATCH);
    if (result.status === "expired") return jsonError(400, REFERRAL_EXPIRED);
    if (result.status === "already_processed") return Response.json({ success: true, data: { alreadyProcessed: true } });
    return Response.json({ success: true, data: { processed: true } });
  } catch (error) {
    console.error(`[rewards/apply-referral] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to apply referral");
  }
});
