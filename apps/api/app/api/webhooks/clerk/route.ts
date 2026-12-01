import { verifyWebhook } from "@clerk/backend/webhooks";
import {
  deleteUserByClerkId,
  linkOrCreateUserFromClerk,
  updateUserFromClerk,
} from "@laneta/core/users";
import { clerkUserInputFromJSON, clerkUserUpdateFromJSON } from "@/lib/clerk";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/clerk — keeps our User table in sync with Clerk.
 * Signed by Clerk (Svix). Handles user.created, user.updated, user.deleted.
 *
 * Not ported yet (each moves with its own feature): welcome/testimonial/admin
 * emails, PostHog identify/capture/alias, referral processing, and the
 * admin "user:created" socket event.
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
          console.error(`[clerk-webhook] no email for Clerk user ${event.data.id}`);
          return jsonError(400, "No email found for user");
        }
        // Links by email when a row already has it, so a missed user.deleted for an
        // earlier Clerk account doesn't make this fail on the unique email forever.
        const { created } = await linkOrCreateUserFromClerk(input);
        console.info(`[clerk-webhook] user.created ${event.data.id} (${created ? "created" : "already existed or linked"})`);
        break;
      }
      case "user.updated": {
        const user = await updateUserFromClerk(clerkUserUpdateFromJSON(event.data));
        console.info(`[clerk-webhook] user.updated ${event.data.id} (${user ? "synced" : "not found"})`);
        break;
      }
      case "user.deleted": {
        const deleted = event.data.id ? await deleteUserByClerkId(event.data.id) : null;
        console.info(`[clerk-webhook] user.deleted ${event.data.id} (${deleted ? "deleted" : "not found"})`);
        break;
      }
      default:
        console.info(`[clerk-webhook] ignored ${event.type}`);
    }
  } catch (error) {
    // 500 so Clerk retries (e.g. database briefly unavailable).
    console.error(`[clerk-webhook] failed handling ${event.type}:`, error);
    return jsonError(500, "Webhook handling failed");
  }

  return Response.json({ received: true });
}
