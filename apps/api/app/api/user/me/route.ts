import { isClerkAPIResponseError } from "@clerk/backend/errors";
import { SIGNUP_EMAIL_WAIT_MS, sendSignupEmails } from "@laneta/core/email";
import { clerkNameUpdate, updateProfile, validateProfileUpdate, type ProfileUpdate } from "@laneta/core/profile";
import { identifyUser, trackSignup, type Change } from "@laneta/analytics";
import { EmailInUseError, formatUserResponse, linkOrCreateUserFromClerk, type AuthUser } from "@laneta/core/users";
import { getAnalytics, trackLoginOnce, trackWelcomeEmail } from "@/lib/analytics";
import { withAuth } from "@/lib/auth";
import { ClerkDeadlineError, clerkClient, clerkUserExists, clerkUserInputFromUser, withClerkRetry } from "@/lib/clerk";
import { jsonError, readJson, validationError } from "@/lib/http";
import { checkRateLimit, RATE_LIMITS, withHeaders } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * The most PATCH waits for Clerk's name update, retries included. Clerk is called
 * before updateProfile opens its transaction, so this wait holds no row lock or
 * database connection.
 */
const CLERK_NAME_UPDATE_DEADLINE_MS = 5_000;

/**
 * What happened to the name change in Clerk. In every case the database is never
 * written, so none of the request's fields are saved there.
 * - rejected: Clerk refused the name (400/422): not applied anywhere.
 * - failed: Clerk failed (other errors, retries used up): not applied.
 * - unknown: Clerk didn't answer in time. The request may still be applied in Clerk,
 *   and its user.updated webhook would then save the name (only the name).
 *   Sending the same PATCH again is safe and leaves everything consistent.
 */
type ClerkOutcome = "rejected" | "failed" | "unknown";

/** The Clerk step failed, before PATCH wrote anything to the database. */
class ClerkUpdateError extends Error {
  constructor(
    readonly outcome: ClerkOutcome,
    cause: unknown,
  ) {
    super(`Clerk name update ${outcome}`, { cause });
  }
}

function clerkOutcome(error: unknown): ClerkOutcome {
  if (error instanceof ClerkDeadlineError) return "unknown";
  if (isClerkAPIResponseError(error) && (error.status === 400 || error.status === 422)) return "rejected";
  return "failed";
}

/** Clerk's own message for a refused name, e.g. "first_name is invalid". */
function clerkRejection(error: unknown): string {
  const first = isClerkAPIResponseError(error) ? error.errors[0] : undefined;
  return first?.longMessage || first?.message || "Name rejected by auth provider";
}

/**
 * GET /api/user/me — the signed-in user's profile (and the PostHog "user_logged_in" event,
 * once per session).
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
    if (auth.kind === "user") {
      // PostHog "user_logged_in", once per Clerk session (Redis-deduped); never delays the response.
      trackLoginOnce(_req, auth.user);
      return Response.json({ success: true, user: formatUserResponse(auth.user) });
    }

    try {
      const clerkUser = await withClerkRetry(() => clerkClient().users.getUser(auth.clerkId));
      const input = clerkUserInputFromUser(clerkUser);
      if (!input) return jsonError(400, "No verified email found for user");

      const { user, created } = await linkOrCreateUserFromClerk(input, { clerkUserExists });
      console.info(`[user/me] fallback ${created ? "created" : "linked"} user for ${auth.clerkId}`);
      // withAuth checked the ban before this row was linked to the Clerk id, so check it again.
      if (user.isBanned) return jsonError(403, "Your account has been suspended");
      // Not ported yet: the testimonial email (deferred, see @laneta/core/email).
      const analytics = getAnalytics();
      if (created) {
        trackSignup(
          analytics,
          { ...user, signupMethod: input.signupMethod },
          { signupMethod: input.signupMethod, createdVia: "me_fallback", referralCode: input.referralCode ?? null },
          clerkUser.unsafeMetadata?.ph_did,
        );
      } else {
        analytics.trackUser(user, "account_linked_existing", { previous_clerk_id: null, new_clerk_id: auth.clerkId });
      }
      if (created) trackWelcomeEmail(user, input.signupMethod, await sendSignupEmails({ ...user, signupMethod: input.signupMethod }, {}, { waitMs: SIGNUP_EMAIL_WAIT_MS }));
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
 * A name change is pushed to Clerk first; only after Clerk accepts it does one short
 * database transaction save the whole update. The transaction never waits on the
 * network, so it holds row locks and a pooled connection for milliseconds. Brief
 * Clerk errors (429, 5xx, network) are retried (withClerkRetry) within
 * CLERK_NAME_UPDATE_DEADLINE_MS. Then:
 * - Clerk refuses the name (400/422) → 400 with Clerk's message; nothing saved.
 * - Clerk fails → 502; nothing saved anywhere.
 * - Clerk doesn't answer in time → 502; nothing saved in our database. The name may
 *   still change in Clerk, and then in our database through the user.updated webhook;
 *   the other fields don't. Retrying the same request is safe.
 * - Clerk succeeds but the database write fails (rare) → 500. The name is changed in
 *   Clerk and its user.updated webhook mirrors it into the database; the request's
 *   other fields aren't saved. Retrying the same request is safe.
 * We write the name here too, so the response already shows the change.
 *
 * Rate limited to 10 requests a minute per user (laneta-server's sensitiveRateLimit,
 * which counted per IP), on top of the general per-IP limit in proxy.ts. Counted after
 * auth, so people sharing an IP don't use up each other's limit.
 *
 * PostHog: "user_profile_updated" (each changed field, old and new value), "weekly_digest_toggled",
 * "promotions_toggled", and "user_profile_update_failed" with the reason.
 */
export const PATCH = withAuth(
  async (req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");

    const { blocked, headers } = await checkRateLimit(req, RATE_LIMITS.sensitive, `user:${auth.user.id}`);
    if (blocked) return blocked;
    return withHeaders(await updateMe(req, auth.user, auth.clerkId), headers);
  },
  { allowMissingUser: true },
);

/** The PATCH /me update itself, once auth and the rate limit have passed. */
async function updateMe(req: Request, before: AuthUser, clerkId: string): Promise<Response> {
  const userId = before.id;
  const analytics = getAnalytics();
  const parsed = await readJson(req);
  if (!parsed.ok) {
    analytics.trackUser(before, "user_profile_update_failed", { reason: "invalid_json", fields: [] });
    return jsonError(400, "Request body must be JSON");
  }

  const validation = validateProfileUpdate(parsed.body);
  if (!validation.ok) {
    analytics.trackUser(before, "user_profile_update_failed", {
      reason: `validation: ${validation.details.join("; ")}`,
      fields: sentFields(parsed.body),
    });
    return validationError(validation.details);
  }

  const nameUpdate = clerkNameUpdate(validation.data);

  try {
    if (nameUpdate) {
      try {
        await withClerkRetry(() => clerkClient().users.updateUser(clerkId, nameUpdate), {
          deadlineMs: CLERK_NAME_UPDATE_DEADLINE_MS,
        });
      } catch (error) {
        throw new ClerkUpdateError(clerkOutcome(error), error);
      }
    }
    const user = await updateProfile(userId, validation.data);
    trackProfileChanges(before, validation.data);
    return Response.json({ success: true, user: formatUserResponse(user) });
  } catch (error) {
    if (error instanceof ClerkUpdateError) {
      analytics.trackUser(before, "user_profile_update_failed", {
        reason: `clerk_${error.outcome}`,
        fields: sentFields(parsed.body),
      });
      if (error.outcome === "rejected") {
        console.warn(`[user/me] Clerk rejected the name for ${clerkId}; nothing saved:`, error.cause);
        return jsonError(400, clerkRejection(error.cause));
      }
      if (error.outcome === "unknown") {
        console.error(
          `[user/me] Clerk didn't answer in time for ${clerkId}; nothing saved in the database, the name may still change in Clerk:`,
          error.cause,
        );
      } else {
        console.error(`[user/me] Clerk name update ${error.outcome} for ${clerkId}; nothing saved:`, error.cause);
      }
      return jsonError(502, "Failed to update profile with auth provider");
    }
    if (nameUpdate) {
      console.error(
        `[user/me] update failed for user ${userId} after Clerk accepted the name; the user.updated webhook will sync the name:`,
        error,
      );
    } else {
      console.error(`[user/me] update failed for user ${userId}:`, error);
    }
    return jsonError(500, "Failed to update user");
  }
}

/** The top-level field names a request body sent (for failed updates). */
function sentFields(body: unknown): string[] {
  return body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The PostHog events for a saved profile update: user_profile_updated with each field
 * that really changed (old and new value), plus weekly_digest_toggled and
 * promotions_toggled when those switches moved. The person profile is refreshed too.
 */
function trackProfileChanges(before: AuthUser, data: ProfileUpdate): void {
  const prefs = before.preferences;
  const email = data.emailPreferences ?? {};
  const pairs: [string, unknown, unknown][] = [
    ["first_name", before.firstName, data.firstName],
    ["last_name", before.lastName, data.lastName],
    ["phone", before.phoneNumber, data.phoneNumber],
    ["time_zone", before.timeZone, data.timeZone],
    ["language", prefs?.language, data.language],
    ["existing_accounts", prefs?.existingAccounts, data.existingAccounts],
    ["amount_to_bet", prefs?.amountToBet, data.amountToBet],
    ["time_to_spend_minutes", prefs?.timeToSpendMinutes, data.timeToSpendMinutes],
    ["alerts", prefs?.alerts, data.alerts],
    ...Object.entries(email).map(
      ([key, value]) => [key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), prefs?.[key as keyof typeof prefs], value] as [string, unknown, unknown],
    ),
  ];
  const changes: Record<string, Change<unknown>> = {};
  for (const [field, from, to] of pairs) {
    if (to !== undefined && !same(from, to)) changes[field] = { from: from ?? null, to };
  }
  const analytics = getAnalytics();
  analytics.trackUser(before, "user_profile_updated", { changed_fields: Object.keys(changes), changes });
  if (email.weeklyDigest !== undefined && !same(prefs?.weeklyDigest, email.weeklyDigest)) {
    analytics.trackUser(before, "weekly_digest_toggled", { from: prefs?.weeklyDigest ?? null, to: email.weeklyDigest });
  }
  if (email.promotions !== undefined && !same(prefs?.promotions, email.promotions)) {
    analytics.trackUser(before, "promotions_toggled", { from: prefs?.promotions ?? null, to: email.promotions });
  }
  identifyUser(analytics, {
    ...before,
    firstName: data.firstName ?? before.firstName,
    lastName: data.lastName ?? before.lastName,
    timeZone: data.timeZone ?? before.timeZone,
    preferences: {
      language: data.language ?? prefs?.language,
      alerts: data.alerts ?? prefs?.alerts,
      weeklyDigest: email.weeklyDigest ?? prefs?.weeklyDigest,
      promotions: email.promotions ?? prefs?.promotions,
    },
  });
}
