import { applyReferral } from "@laneta/core/rewards";
import { reportError } from "./errors";

/**
 * Applies the referral code a new user signed up with (Clerk unsafeMetadata.referralCode),
 * through the same applyReferral as POST /api/rewards/apply-referral: once per user
 * (User.referralAppliedAt), the referrer's points through the points writer.
 *
 * Call it only when the user row was just created, so a retried webhook or a later
 * /me never applies it again. Never throws: an invalid or own code is logged, an
 * unexpected error is reported, and the caller answers as usual. Awaited by the
 * callers (one short transaction), so it finishes before the response: a promise
 * left running after a Next.js response can be cut off on serverless.
 */
export async function applySignupReferral(userId: string, code: string | undefined, where: string): Promise<void> {
  if (!code) return;
  try {
    const result = await applyReferral(userId, code);
    if (result.status === "invalid") {
      console.warn(`[${where}] signup referral code for user ${userId} is unknown or the user's own; not applied`);
    } else if (result.status === "already_processed") {
      console.info(`[${where}] signup referral for user ${userId} was already applied`);
    } else {
      console.info(`[${where}] signup referral applied for user ${userId} (points ${result.pointsAwarded ? "awarded" : "not awarded: task inactive"})`);
    }
  } catch (error) {
    reportError(error, { where, userId, step: "signup-referral" });
  }
}
