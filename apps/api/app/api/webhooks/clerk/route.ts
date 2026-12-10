import { verifyWebhook } from "@clerk/backend/webhooks";
import { SIGNUP_EMAIL_WAIT_MS, sendSignupEmails } from "@laneta/core/email";
import { applySignupReferral } from "@laneta/core/rewards";
import {
  deleteUserByClerkId,
  EmailInUseError,
  linkOrCreateUserFromClerk,
  updateUserFromClerk,
} from "@laneta/core/users";
import { clerkUserExists, clerkUserInputFromUser, clerkUserUpdateFromUser, currentClerkUser } from "@/lib/clerk";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/clerk — keeps our User table in sync with Clerk.
 * Signed by Clerk (Svix). Handles user.created, user.updated, user.deleted.
 *
 * Known cases that a retry can't fix are answered 200 and logged. Any other error
 * is answered 500, so Svix retries the delivery on its schedule (about a day, then
 * it is marked failed in the Clerk dashboard). Every handler is safe to repeat.
 *
 * A newly created user (by user.created, or by user.updated when user.created
 * hasn't arrived) gets the welcome email and the team gets a new-signup
 * notification (sendSignupEmails; an email failure is logged, never a 500).
 * The response waits for them at most SIGNUP_EMAIL_WAIT_MS; sends and welcome
 * retries still running then finish in the background.
 *
 * The referral code saved at signup (referredBy) is applied once (user.created,
 * and user.updated when it creates the row): the referrer's signupCount and,
 * while the referral task is active, their points. A database error here is a
 * 500, so the delivery is retried (laneta-server lost the referral).
 *
 * Not ported yet (each moves with its own feature): the testimonial email
 * (deferred; QStash replaced by Resend scheduledAt), PostHog
 * identify/capture/alias, and the admin "user:created" socket event.
 */
export async function POST(req: Request): Promise<Response> {
  const signingSecret = process.env.CLERK_WEBHOOK_SECRET;
  if (!signingSecret) {
    console.error("[clerk-webhook] CLERK_WEBHOOK_SECRET is not set");
    return jsonError(500, "Webhook secret not configured");
  }

  let event;
  try {
    event = await verifyWebhook(req, { signingSecret });
  } catch (error) {
    console.warn("[clerk-webhook] verification failed:", (error as Error).message);
    return jsonError(400, "Webhook verification failed");
  }

  try {
    switch (event.type) {
      // Both events read Clerk's current user instead of the event payload: deliveries
      // aren't ordered and a failed one is retried later (for about a day), so a payload
      // can be older than data we already stored.
      case "user.created": {
        const clerkUser = await currentClerkUser(event.data.id);
        if (!clerkUser) {
          // Known case, 200: deleted in Clerk since; there is nothing to create.
          console.info(`[clerk-webhook] user.created ${event.data.id} (gone from Clerk; ignored)`);
          break;
        }
        const input = clerkUserInputFromUser(clerkUser);
        if (!input) {
          // Known case, 200: a retry finds the same. /me creates the user once the email is verified.
          console.warn(`[clerk-webhook] no verified primary email for Clerk user ${event.data.id}; user not created`);
          break;
        }
        // Links by email when a row already has it, so a missed user.deleted for an
        // earlier Clerk account doesn't make this fail on the unique email forever.
        const { user, created } = await linkOrCreateUserFromClerk(input, { clerkUserExists });
        console.info(`[clerk-webhook] user.created ${event.data.id} (${created ? "created" : "already existed or linked"})`);
        // Only the call that created the row sends, so /me and a retried delivery don't repeat it.
        if (created) await sendSignupEmails({ ...user, signupMethod: input.signupMethod }, {}, { waitMs: SIGNUP_EMAIL_WAIT_MS });
        // Also when the row already existed (/me created it first): applying is once only.
        await applyReferralFromSignup(user.id, event.type);
        break;
      }
      case "user.updated": {
        const clerkUser = await currentClerkUser(event.data.id);
        if (!clerkUser) {
          // Known case, 200: deleted in Clerk since; its user.deleted event handles our row.
          console.info(`[clerk-webhook] user.updated ${event.data.id} (gone from Clerk; ignored)`);
          break;
        }
        const update = clerkUserUpdateFromUser(clerkUser);
        if (await updateUserFromClerk(update)) {
          console.info(`[clerk-webhook] user.updated ${event.data.id} (synced)`);
          break;
        }
        // No row yet: user.created failed and hasn't been retried, and /me hasn't run.
        // Create it now from the current data; acknowledging without it would lose this
        // update, since the late user.created can't know about it.
        const input = clerkUserInputFromUser(clerkUser);
        if (!input) {
          // Known case, 200: /me creates the user once the email is verified.
          console.warn(`[clerk-webhook] user.updated ${event.data.id}: no verified primary email; user not created`);
          break;
        }
        const { user, created } = await linkOrCreateUserFromClerk(input, { clerkUserExists });
        // Sync again: the row may have been written by user.created or /me from older data
        // in the meantime, or linked by email; this also sets the last sign-in.
        // A row we keep as deleted stays unchanged (updateUserFromClerk skips it).
        const synced = await updateUserFromClerk(update);
        console.info(
          `[clerk-webhook] user.updated ${event.data.id} (${created ? "created" : "already existed or linked"}, ${synced ? "synced" : "row is deleted; unchanged"})`,
        );
        // Whoever creates the row sends the signup emails (as user.created and /me do):
        // the late user.created will find the row and send nothing.
        if (created) {
          await sendSignupEmails({ ...(synced ?? user), signupMethod: input.signupMethod }, {}, { waitMs: SIGNUP_EMAIL_WAIT_MS });
          await applyReferralFromSignup(user.id, event.type);
        }
        break;
      }
      case "user.deleted": {
        const deleted = event.data.id ? await deleteUserByClerkId(event.data.id) : null;
        console.info(`[clerk-webhook] user.deleted ${event.data.id} (${deleted ? "soft-deleted" : "not found or already deleted"})`);
        break;
      }
      default:
        console.info(`[clerk-webhook] ignored ${event.type}`);
    }
  } catch (error) {
    if (error instanceof EmailInUseError) {
      // Known case, 200: the email belongs to an admin or to a Clerk account that still exists.
      // A retry would hit the same row; /me answers this user with 409.
      console.warn(`[clerk-webhook] ${event.type} ${event.data.id}: email already belongs to another account; user not linked`);
      return Response.json({ received: true });
    }
    // Unexpected (database or Clerk API down, missing seed, a bug): 500 so Svix retries.
    const deliveryId = req.headers.get("svix-id");
    console.error(`[clerk-webhook] failed handling ${event.type} for ${event.data.id} (delivery ${deliveryId}):`, error);
    return jsonError(500, "Webhook handling failed");
  }

  return Response.json({ received: true });
}

/** Applies the signup referral code; an unknown or own code is logged (200), a database error throws (500, retried). */
async function applyReferralFromSignup(userId: string, eventType: string): Promise<void> {
  const result = await applySignupReferral(userId);
  if (result.status === "no_code" || result.status === "already_processed") return;
  if (result.status === "processed") {
    console.info(`[clerk-webhook] ${eventType}: referral applied for user ${userId} (${result.pointsAwarded ? "referrer awarded: onboarding already completed" : "referrer is paid when onboarding completes"})`);
  } else {
    console.warn(`[clerk-webhook] ${eventType}: signup referral code for user ${userId} not applied (${result.status})`);
  }
}
