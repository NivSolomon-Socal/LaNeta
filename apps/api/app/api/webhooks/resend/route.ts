import { campaignStatusForEvent, recordRecipientResult } from "@laneta/core/campaigns";
import { applyResendEmailEvent } from "@laneta/core/email-events";
import { emitToAdmins } from "@laneta/core/realtime";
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
 * A delivery is deduplicated by svix-id in Redis (lib/webhook-dedup): claimed for 5 min
 * while it is handled, remembered for 24h once handled, and released on a 500 so the
 * retry is handled. A repeat of a handled delivery answers 200 `skipped: "duplicate"`;
 * a repeat while the first attempt is still running answers 409, so Resend retries
 * later instead of the event being lost if that attempt fails (laneta-server answered
 * 200). Without Redis every delivery is handled; every write is safe to repeat.
 *
 * Changes from laneta-server:
 * - An unexpected error (database down) answers 500 so Resend retries; laneta-server
 *   answered 400 "Webhook verification failed" for every error.
 * - Error bodies are `{ success: false, error }` like every route here (was `{ error }`);
 *   Resend reads only the status.
 * - What the event does (statuses only move forward, first open/click kept, hard-bounce
 *   suppression fixed) is in @laneta/core/email-events.
 *
 * Campaign emails also move their CampaignRecipient forward and update the campaign and
 * step counters (sent, delivered, opened, clicked; a bounce or complaint counts as
 * bounced). Safe on a retried or late delivery: a recipient never moves back and a
 * counter is added to only once.
 *
 * Not ported yet:
 * - email.received (inbound support tickets, removed) and contact.unsubscribed.
 *
 * Admin socket events, as laneta-server: `email:delivered` for every applied event and
 * `campaign:progress` for campaign emails (the admin app refreshes its campaign views).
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
  if (claim.state === "done") {
    console.info(`[resend-webhook] delivery ${svixId}: duplicate, skipped`);
    return Response.json({ received: true, skipped: "duplicate" });
  }
  if (claim.state === "processing") {
    console.warn(`[resend-webhook] delivery ${svixId}: an earlier attempt is still being handled; asking Resend to retry later`);
    return jsonError(409, "Delivery already being handled");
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
        {
          const type = String((payload as { type?: unknown }).type ?? "");
          const campaignStatus = campaignStatusForEvent(type);
          // The bounce or failure reason goes on the recipient too (the admin's recipients table shows it).
          const campaignId = campaignStatus ? await recordRecipientResult(result.emailLogId, campaignStatus, result.errorMessage) : null;
          // Live updates for the admin dashboard, as laneta-server sent them (never throws).
          emitToAdmins("email:delivered", { emailLogId: result.emailLogId, type, campaignId });
          if (campaignId) emitToAdmins("campaign:progress", { campaignId, emailLogId: result.emailLogId, type });
        }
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
