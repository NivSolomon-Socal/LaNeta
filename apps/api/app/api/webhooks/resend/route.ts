import { applyResendEmailEvent } from "@laneta/core/email-events";
import { Webhook } from "svix";
import { jsonError } from "@/lib/http";
import { claimWebhookDelivery } from "@/lib/webhook-dedup";

export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/resend — Resend delivery events → EmailLog.
 * Signed by Resend through Svix (RESEND_WEBHOOK_SECRET). Matches laneta-server
 * routes/resendWebhook.js: same status codes and error strings, `{ received: true }`
 * on success, plus `skipped: "no email_id" | "no matching log" | "duplicate"` when
 * nothing was done.
 *
 * A delivery is deduplicated by svix-id in Redis, like laneta-server: claimed for 5 min
 * while it is handled, remembered for 24h once handled, and released on a 500 so the
 * retry is handled. Without Redis every delivery is handled; every write is safe to
 * repeat, so that only costs repeated work.
 *
 * Changes from laneta-server:
 * - An unexpected error (database down) answers 500 so Resend retries; laneta-server
 *   answered 400 "Webhook verification failed" for every error.
 * - Error bodies are `{ success: false, error }` like every route here (was `{ error }`);
 *   Resend reads only the status.
 * - What the event does (statuses only move forward, first open/click kept, hard-bounce
 *   suppression fixed) is in @laneta/core/email-events.
 *
 * Not ported yet:
 * - email.received (inbound support tickets, removed), contact.unsubscribed, campaign
 *   counters and the admin socket events.
 */
export async function POST(req: Request): Promise<Response> {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[resend-webhook] RESEND_WEBHOOK_SECRET is not set");
    return jsonError(500, "Webhook secret not configured");
  }

  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");
  if (!svixId || !svixTimestamp || !svixSignature) return jsonError(400, "Missing svix headers");

  let payload: unknown;
  try {
    const body = await req.text();
    // svix 2.x verify() only checks the signature (it returns nothing); parse after it passes.
    new Webhook(secret).verify(body, {
      "svix-id": svixId,
      "svix-timestamp": svixTimestamp,
      "svix-signature": svixSignature,
    });
    payload = JSON.parse(body);
  } catch (error) {
    console.warn(`[resend-webhook] verification failed for delivery ${svixId}: ${(error as Error).message}`);
    return jsonError(400, "Webhook verification failed");
  }

  const claim = await claimWebhookDelivery(svixId, "[resend-webhook]");
  if (claim.duplicate) {
    console.info(`[resend-webhook] delivery ${svixId}: duplicate, skipped`);
    return Response.json({ received: true, skipped: "duplicate" });
  }

  try {
    const result = await applyResendEmailEvent(payload);
    switch (result.outcome) {
      case "skipped":
        console.info(`[resend-webhook] delivery ${svixId}: skipped (${result.reason})`);
        await claim.handled();
        return Response.json({ received: true, skipped: result.reason });
      case "ignored":
        console.info(`[resend-webhook] delivery ${svixId}: ${result.type} not tracked`);
        break;
      case "applied":
        console.info(
          `[resend-webhook] delivery ${svixId}: EmailLog ${result.emailLogId} ${result.changed ? "updated" : "unchanged (already applied)"}` +
            (result.suppressedUserId ? `; email preferences turned off for user ${result.suppressedUserId}` : ""),
        );
        break;
    }
  } catch (error) {
    // Unexpected (database down, a bug): 500 so Resend retries the delivery.
    console.error(`[resend-webhook] failed handling delivery ${svixId}:`, error);
    await claim.failed();
    return jsonError(500, "Webhook handling failed");
  }

  await claim.handled();
  return Response.json({ received: true });
}
