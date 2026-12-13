import {
  getWebhookSecret,
  notifyOrderChange,
  recordAndProcessWebhook,
  SIGNATURE_HEADER,
  verifyWebhookSignature,
  webhookEventId,
  webhookEventType,
} from "@laneta/core/tremendous";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/tremendous — gift-card order and reward events.
 * Signed with HMAC-SHA256 of the raw body (`Tremendous-Webhook-Signature:
 * sha256=<hex>`, TREMENDOUS_WEBHOOK_SECRET), compared in constant time. Same
 * status codes and messages as laneta-server routes/tremendousWebhook.js:
 * 500 without a secret, 401 "invalid signature", 400 "malformed body", and
 * `{ received: true }` on success. Not rate limited (webhooks are exempt in proxy.ts).
 *
 * Every event is stored in TremendousWebhookEvent (admin replay) and is
 * applied by @laneta/core/tremendous: statuses only move forward, an
 * unknown order or an event we don't track changes nothing, and a repeat
 * changes nothing. When Tremendous delivers a card, the player gets the
 * "reward delivered" email, once.
 *
 * Changed from laneta-server:
 * - The event is stored and handled BEFORE answering. laneta-server answered 200
 *   first, so a database error lost the event for good (Tremendous doesn't
 *   retry a 200). Now a storage or handling error answers 500 so Tremendous
 *   retries, and a retried event that never finished is handled again.
 * - A processed event seen again answers 200 `skipped: "duplicate"`.
 * - Error bodies are `{ success: false, error }` like every route here.
 *
 * Not ported yet: the `tremendous:order:updated` admin socket event and the
 * player events (`rewards:claim_fulfilled`, `rewards:claim_failed`), which come
 * with the Socket.io server in apps/worker.
 */
export async function POST(req: Request): Promise<Response> {
  let secret: string;
  try {
    secret = getWebhookSecret();
  } catch {
    console.error("[tremendous-webhook] TREMENDOUS_WEBHOOK_SECRET is not set");
    return jsonError(500, "Webhook secret not configured");
  }

  const raw = await req.text();
  if (!verifyWebhookSignature(raw, req.headers.get(SIGNATURE_HEADER), secret)) {
    console.warn("[tremendous-webhook] invalid signature");
    return jsonError(401, "invalid signature");
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    console.warn("[tremendous-webhook] malformed JSON");
    return jsonError(400, "malformed body");
  }

  const eventId = webhookEventId(payload, raw);
  const eventType = webhookEventType(payload);
  try {
    const result = await recordAndProcessWebhook({ eventId, eventType, payload });
    if (result.status === "duplicate") {
      console.info(`[tremendous-webhook] event ${eventId} (${eventType}): duplicate, skipped`);
      return Response.json({ received: true, skipped: "duplicate" });
    }
    if (result.status === "failed") {
      console.error(`[tremendous-webhook] event ${eventId} (${eventType}) failed: ${result.error}`);
      return jsonError(500, "Webhook handling failed");
    }
    if (result.handled.status === "applied") await notifyOrderChange(result.handled.outcome);
    return Response.json({ received: true });
  } catch (error) {
    console.error(`[tremendous-webhook] could not store event ${eventId} (${eventType}):`, error);
    return jsonError(500, "Webhook handling failed");
  }
}
