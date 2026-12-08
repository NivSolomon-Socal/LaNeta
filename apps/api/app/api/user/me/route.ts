import { isClerkAPIResponseError } from "@clerk/backend/errors";
import { SIGNUP_EMAIL_WAIT_MS, sendSignupEmails } from "@laneta/core/email";
import { clerkNameUpdate, updateProfile, validateProfileUpdate } from "@laneta/core/profile";
import { EmailInUseError, formatUserResponse, linkOrCreateUserFromClerk } from "@laneta/core/users";
import { withAuth } from "@/lib/auth";
import { clerkClient, clerkUserExists, clerkUserInputFromUser, withClerkRetry } from "@/lib/clerk";
import { jsonError, readJson, validationError } from "@/lib/http";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * How long PATCH waits for Clerk's name update, retries included. It must end well
 * before updateProfile's transaction timeout (10s), so a slow Clerk rolls back
 * cleanly (502) instead of the transaction expiring under it (500).
 */
const CLERK_NAME_UPDATE_DEADLINE_MS = 5_000;

/** Clerk rejected the name change inside PATCH's transaction, which is then rolled back. */
class ClerkUpdateError extends Error {
  constructor(cause: unknown) {
    super("Clerk name update failed", { cause });
  }
}

/**
 * GET /api/user/me — the signed-in user's profile.
 * If the user.created webhook hasn't reached us yet, creates the user from
 * Clerk's data (or links an existing row with the same email). When it creates
 * the user, it sends the signup emails (welcome + team notification) instead of
 * the webhook, which then finds the row and sends nothing. The response waits for
 * them at most SIGNUP_EMAIL_WAIT_MS; the rest finishes in the background.
 *
 * Clients must call this first after sign-in: other routes answer 401/404
 * until the user row exists, and this is the only place that creates it
 * without the webhook.
 */
export const GET = withAuth(
  async (_req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    // Response shape { success, user } matches laneta-server, which the frontends read.
    // Not ported yet: PostHog "user_logged_in" (once per session, Redis-deduped) moves with analytics.
    if (auth.kind === "user") return Response.json({ success: true, user: formatUserResponse(auth.user) });

    try {
      const input = clerkUserInputFromUser(await withClerkRetry(() => clerkClient().users.getUser(auth.clerkId)));
      if (!input) return jsonError(400, "No verified email found for user");

      const { user, created } = await linkOrCreateUserFromClerk(input, { clerkUserExists });
      console.info(`[user/me] fallback ${created ? "created" : "linked"} user for ${auth.clerkId}`);
      // withAuth checked the ban before this row was linked to the Clerk id, so check it again.
      if (user.isBanned) return jsonError(403, "Your account has been suspended");
      // Not ported yet: the testimonial email (deferred, see @laneta/core/email).
      if (created) await sendSignupEmails({ ...user, signupMethod: input.signupMethod }, {}, { waitMs: SIGNUP_EMAIL_WAIT_MS });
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
 *   Brief Clerk errors (429, 5xx, network) are retried first (withClerkRetry); the
 *   whole Clerk step is limited to CLERK_NAME_UPDATE_DEADLINE_MS. A request that timed
 *   out may still reach Clerk later; its user.updated webhook then mirrors the name.
 * - a write fails → Clerk is never called and we answer 500.
 * - Clerk succeeds but the commit fails (rare) → 500; Clerk's user.updated webhook
 *   still mirrors the name into the database.
 * We write the name here too, so the response already shows the change.
 *
 * Rate limited to 10 requests a minute per user (laneta-server's sensitiveRateLimit,
 * which counted per IP), on top of the general per-IP limit in proxy.ts. Counted after
 * auth, so people sharing an IP don't use up each other's limit.
 *
 * Not ported yet: PostHog "user_profile_updated" (moves with analytics).
 */
export const PATCH = withAuth(
  async (req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    const { blocked, headers } = await checkRateLimit(req, RATE_LIMITS.sensitive, `user:${auth.user.id}`);
    if (blocked) return blocked;
    return withHeaders(await updateMe(req, auth.user.id, auth.clerkId), headers);
  },
  { allowMissingUser: true },
);

/** The PATCH /me update itself, once auth and the rate limit have passed. */
async function updateMe(req: Request, userId: string, clerkId: string): Promise<Response> {
  const parsed = await readJson(req);
  if (!parsed.ok) return jsonError(400, "Request body must be JSON");

  const validation = validateProfileUpdate(parsed.body);
  if (!validation.ok) return validationError(validation.details);

  const nameUpdate = clerkNameUpdate(validation.data);
  const beforeCommit = nameUpdate
    ? async () => {
        try {
          await withClerkRetry(() => clerkClient().users.updateUser(clerkId, nameUpdate), {
            deadlineMs: CLERK_NAME_UPDATE_DEADLINE_MS,
          });
        } catch (error) {
          throw new ClerkUpdateError(error);
        }
      }
    : undefined;

  try {
    const user = await updateProfile(userId, validation.data, { beforeCommit });
    return Response.json({ success: true, user: formatUserResponse(user) });
  } catch (error) {
    if (error instanceof ClerkUpdateError) {
      console.error(`[user/me] Clerk name update failed for ${clerkId}; nothing saved:`, error.cause);
      return jsonError(502, "Failed to update profile with auth provider");
    }
    console.error(`[user/me] update failed for user ${userId}:`, error);
    return jsonError(500, "Failed to update user");
  }
}
