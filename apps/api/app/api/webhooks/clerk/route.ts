import { verifyWebhook } from "@clerk/backend/webhooks";
import { sendSignupEmails } from "@laneta/core/email";
import {
  deleteUserByClerkId,
  EmailInUseError,
  linkOrCreateUserFromClerk,
  updateUserFromClerk,
} from "@laneta/core/users";
import { clerkUserExists, clerkUserInputFromJSON, currentClerkUserUpdate } from "@/lib/clerk";
import { jsonError } from "@/lib/http";
import { applySignupReferral } from "@/lib/referral";

export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/clerk — keeps our User table in sync with Clerk.
 * Signed by Clerk (Svix). Handles user.created, user.updated, user.deleted.
 *
 * Known cases that a retry can't fix are answered 200 and logged. Any other error
 * is answered 500, so Svix retries the delivery on its schedule (about a day, then
 * it is marked failed in the Clerk dashboard). Every handler is safe to repeat.
 *
 * A newly created user gets the welcome email and the team gets a new-signup
 * notification (sendSignupEmails; an email failure is logged, never a 500),
 * and the referral code from Clerk's unsafe_metadata.referralCode is applied
 * (applySignupReferral; an invalid code or a rewards error never makes a 500).
 *
 * Not ported yet (each moves with its own feature): the testimonial email
 * (deferred; QStash replaced by Resend scheduledAt), PostHog
 * identify/capture/alias, and the admin "user:created"
 * socket event.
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
      case "user.created": {
        const input = clerkUserInputFromJSON(event.data);
        if (!input) {
          // Known case, 200: a retry sends the same payload. /me creates the user once the email is verified.
          console.warn(`[clerk-webhook] no verified primary email for Clerk user ${event.data.id}; user not created`);
          break;
        }
        // Links by email when a row already has it, so a missed user.deleted for an
        // earlier Clerk account doesn't make this fail on the unique email forever.
        const { user, created } = await linkOrCreateUserFromClerk(input, { clerkUserExists });
        console.info(`[clerk-webhook] user.created ${event.data.id} (${created ? "created" : "already existed or linked"})`);
        // Only the call that created the row sends, so /me and a retried delivery don't repeat it.
        if (created) {
          await sendSignupEmails({ ...user, signupMethod: input.signupMethod });
          await applySignupReferral(user.id, input.referralCode, "clerk-webhook");
        }
        break;
      }
      case "user.updated": {
        // The payload can be older than what we stored (deliveries aren't ordered and a
        // failed one is retried later), so sync Clerk's current state instead of it.
        const update = await currentClerkUserUpdate(event.data.id);
        if (!update) {
          // Known case, 200: deleted in Clerk since; its user.deleted event handles our row.
          console.info(`[clerk-webhook] user.updated ${event.data.id} (gone from Clerk; ignored)`);
          break;
        }
        const user = await updateUserFromClerk(update);
        console.info(`[clerk-webhook] user.updated ${event.data.id} (${user ? "synced" : "not found"})`);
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
