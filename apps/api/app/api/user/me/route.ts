import { isClerkAPIResponseError } from "@clerk/backend/errors";
import { clerkNameUpdate, updateProfile, validateProfileUpdate } from "@laneta/core/profile";
import { formatUserResponse, linkOrCreateUserFromClerk } from "@laneta/core/users";
import { withAuth } from "@/lib/auth";
import { clerkClient, clerkUserInputFromUser } from "@/lib/clerk";
import { jsonError, readJson, validationError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/user/me — the signed-in user's profile.
 * If the user.created webhook hasn't reached us yet, creates the user from
 * Clerk's data (or links an existing row with the same email).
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
      const input = clerkUserInputFromUser(await clerkClient().users.getUser(auth.clerkId));
      if (!input) return jsonError(400, "No email found for user");

      const { user, created } = await linkOrCreateUserFromClerk(input);
      // Every hit here means Clerk's user.created webhook hadn't reached us yet.
      // A steady stream of these means the webhook is broken (wrong URL or secret):
      // alert on the [clerk-webhook-missed] tag. Moves to Sentry once Sentry is set up.
      console.warn(
        `[clerk-webhook-missed] /me fallback ${created ? "created" : "linked"} user for ${auth.clerkId}`,
      );
      // Welcome/testimonial emails for newly created users move with the email feature.
      return Response.json({ success: true, user: formatUserResponse(user) });
    } catch (error) {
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
 * Name changes go to Clerk first: if Clerk fails we answer 502 and save nothing.
 * Clerk's user.updated webhook mirrors the name back, but we also write it here
 * so the response already shows the change.
 *
 * Not ported yet: sensitiveRateLimit (10/min, needs Redis — comes with withRateLimit)
 * and PostHog "user_profile_updated" (moves with analytics).
 */
export const PATCH = withAuth(
  async (req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    const parsed = await readJson(req);
    if (!parsed.ok) return jsonError(400, "Request body must be JSON");

    const validation = validateProfileUpdate(parsed.body);
    if (!validation.ok) return validationError(validation.details);

    const nameUpdate = clerkNameUpdate(validation.data);
    if (nameUpdate) {
      try {
        await clerkClient().users.updateUser(auth.clerkId, nameUpdate);
      } catch (error) {
        console.error(`[user/me] Clerk name update failed for ${auth.clerkId}:`, error);
        return jsonError(502, "Failed to update profile with auth provider");
      }
    }

    try {
      const user = await updateProfile(auth.user.id, validation.data);
      return Response.json({ success: true, user: formatUserResponse(user) });
    } catch (error) {
      console.error(`[user/me] update failed for user ${auth.user.id}:`, error);
      return jsonError(500, "Failed to update user");
    }
  },
  { allowMissingUser: true },
);
