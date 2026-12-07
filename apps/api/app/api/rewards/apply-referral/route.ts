import { applyReferral, validateReferralBody } from "@laneta/core/rewards";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/rewards/apply-referral { code } — the signed-in (new) user applies
 * a referral code, once. Same responses as laneta-server: 200 { processed },
 * 200 { alreadyProcessed }, 400 "Referral code is required",
 * 400 "Invalid or self-referral code".
 *
 * Changed: the referral is recorded (and the referrer's signupCount counted)
 * even while the referral task is inactive; codes match case-insensitively.
 * The code a user signed up with (Clerk metadata) is also applied by the
 * user.created webhook or the /me fallback (lib/referral.ts); a later call
 * here then answers alreadyProcessed. Not ported yet: socket and PostHog events.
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

  try {
    const result = await applyReferral(auth.user.id, validation.data.code);
    if (result.status === "invalid") return jsonError(400, "Invalid or self-referral code");
    if (result.status === "already_processed") return Response.json({ success: true, data: { alreadyProcessed: true } });
    return Response.json({ success: true, data: { processed: true } });
  } catch (error) {
    console.error(`[rewards/apply-referral] failed for user ${auth.user.id}:`, error);
    return jsonError(500, "Failed to apply referral");
  }
});
