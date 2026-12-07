import { isClerkAPIResponseError } from "@clerk/backend/errors";
import { sendSignupEmails } from "@laneta/core/email";
import { clerkNameUpdate, updateProfile, validateProfileUpdate } from "@laneta/core/profile";
import { EmailInUseError, formatUserResponse, linkOrCreateUserFromClerk } from "@laneta/core/users";
import { withAuth } from "@/lib/auth";
import { clerkClient, clerkUserExists, clerkUserInputFromUser } from "@/lib/clerk";
import { jsonError, readJson, validationError } from "@/lib/http";
import { applySignupReferral } from "@/lib/referral";
import { RATE_LIMITS, withUserRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** Clerk rejected the name change inside PATCH's transaction, which is then rolled back. */
class ClerkUpdateError extends Error {
  constructor(cause: unknown) {
    super("Clerk name update failed", { cause });
  }
}

/**
 * GET /api/user/me — the signed-in user's profile.
 * If the user.created webhook hasn't reached us yet, creates the user from
 * Clerk's data (or links an existing row with the same email).
 *
 * Clients must call this first after sign-in: other routes answer 401/404
 * until the user row exists, and this is the only place that creates it
 * without the webhook.
 *
 * When it creates the user, it sends the signup emails (welcome + team
 * notification) and applies the referral code from Clerk's unsafeMetadata
 * instead of the webhook, which then finds the row and does neither.
 */
export const GET = withAuth(
  async (_req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    // Response shape { success, user } matches laneta-server, which the frontends read.
    // Not ported yet: PostHog "user_logged_in" (once per session, Redis-deduped) moves with analytics.
    if (auth.kind === "user") return Response.json({ success: true, user: formatUserResponse(auth.user) });

    try {
      const input = clerkUserInputFromUser(await clerkClient().users.getUser(auth.clerkId));
      if (!input) return jsonError(400, "No verified email found for user");

      const { user, created } = await linkOrCreateUserFromClerk(input, { clerkUserExists });
      console.info(`[user/me] fallback ${created ? "created" : "linked"} user for ${auth.clerkId}`);
      // withAuth checked the ban before this row was linked to the Clerk id, so check it again.
      if (user.isBanned) return jsonError(403, "Your account has been suspended");
      // Not ported yet: the testimonial email (deferred, see @laneta/core/email).
      if (created) {
        await sendSignupEmails({ ...user, signupMethod: input.signupMethod });
        await applySignupReferral(user.id, input.referralCode, "user/me");
      }
      return Response.json({ success: true, user: formatUserResponse(user) });
    } catch (error) {
      if (error instanceof EmailInUseError) {
        console.warn(`[user/me] ${auth.clerkId}: email belongs to another existing account; not linked`);
        return jsonError(409, "This email is already used by another account");
      }
      // The token is still valid but the user was deleted in Clerk (and the
      // user.deleted webhook already removed our row). laneta-server answered
      // 500 here; 401 makes the client sign out instead of reporting a server error.
      if (isClerkAPIResponseError(error) && error.status === 404) {
        console.warn(`[user/me] Clerk user ${auth.clerkId} no longer exists`);
        return jsonError(401, "Unauthorized - user not found");
      }
      console.error(`[user/me] fallback failed for ${auth.clerkId}:`, error);
      return jsonError(500, "Failed to create user");
    }
  },
  { allowMissingUser: true },
);

/**
 * PATCH /api/user/me — update any subset of the profile and preferences:
 * firstName, lastName, phoneNumber (new), timeZone, language, existingAccounts,
 * amountToBet, timeToSpendMinutes, alerts, emailPreferences.
 *
 * One database transaction holds the whole update. A name change is pushed to Clerk
 * as its last step, after every write succeeded and before the commit:
 * - Clerk fails → the transaction is rolled back and we answer 502: nothing saved anywhere.
 * - a write fails → Clerk is never called and we answer 500.
 * - Clerk succeeds but the commit fails (rare) → 500; Clerk's user.updated webhook
 *   still mirrors the name into the database.
 * We write the name here too, so the response already shows the change.
 *
 * Rate limited to 10 per minute per user (laneta-server's sensitiveRateLimit).
 *
 * Not ported yet: PostHog "user_profile_updated" (moves with analytics).
 */
export const PATCH = withAuth(
  withUserRateLimit(RATE_LIMITS.sensitive, async (req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    const parsed = await readJson(req);
    if (!parsed.ok) return jsonError(400, "Request body must be JSON");

    const validation = validateProfileUpdate(parsed.body);
    if (!validation.ok) return validationError(validation.details);

    const nameUpdate = clerkNameUpdate(validation.data);
    const clerkId = auth.clerkId;
    const beforeCommit = nameUpdate
      ? async () => {
          try {
            await clerkClient().users.updateUser(clerkId, nameUpdate);
          } catch (error) {
            throw new ClerkUpdateError(error);
          }
        }
      : undefined;

    try {
      const user = await updateProfile(auth.user.id, validation.data, { beforeCommit });
      return Response.json({ success: true, user: formatUserResponse(user) });
    } catch (error) {
      if (error instanceof ClerkUpdateError) {
        console.error(`[user/me] Clerk name update failed for ${clerkId}; nothing saved:`, error.cause);
        return jsonError(502, "Failed to update profile with auth provider");
      }
      console.error(`[user/me] update failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to update user");
    }
  }),
  { allowMissingUser: true },
);
