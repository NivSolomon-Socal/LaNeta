import { isClerkAPIResponseError } from "@clerk/backend/errors";
import { SIGNUP_EMAIL_WAIT_MS, sendSignupEmails } from "@laneta/core/email";
import { EmailInUseError, formatUserResponse, linkOrCreateUserFromClerk } from "@laneta/core/users";
import { withAuth } from "@/lib/auth";
import { clerkClient, clerkUserExists, clerkUserInputFromUser, withClerkRetry } from "@/lib/clerk";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/user/me — the signed-in user's profile.
 * If the user.created webhook hasn't reached us yet, creates the user from
 * Clerk's data (or links an existing row with the same email). When it creates
 * the user, it sends the signup emails (welcome + team notification) instead of
 * the webhook, which then finds the row and sends nothing. The response waits for
 * them at most SIGNUP_EMAIL_WAIT_MS; the rest finishes in the background.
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
