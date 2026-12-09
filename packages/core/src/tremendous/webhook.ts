import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Prisma, prisma, type PrismaClient, type TremendousWebhookEvent } from "@laneta/db";
import { getWebhookSecret } from "./config";
import { TremendousError } from "./errors";
import { mapEventToStatus, mapOrderPayloadToStatus, type RemoteOrder } from "./mappers";
import { applyOrderStatus, type StatusOutcome } from "./status";

export const SIGNATURE_HEADER = "tremendous-webhook-signature";

/**
 * `Tremendous-Webhook-Signature` is `sha256=` + the hex HMAC-SHA256 of the raw
 * request body. Compared in constant time. Throws a 500 when no secret is set
 * (laneta-server did too).
 */
export function verifyWebhookSignature(rawBody: string | Buffer, header: string | null | undefined, secret = getWebhookSecret()): boolean {
  if (!header) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The event's own id (`uuid` in real Tremendous events; `id` in older shapes),
 * else a hash of the body, so a resend of the same body is still recognised.
 */
export function webhookEventId(payload: unknown, rawBody: string | Buffer): string {
  const p = payload as { id?: unknown; uuid?: unknown } | null;
  for (const id of [p?.id, p?.uuid]) if (typeof id === "string" && id) return id;
  return createHash("sha256").update(rawBody).digest("hex");
}

export function webhookEventType(payload: unknown): string {
  const p = payload as { event?: unknown; type?: unknown } | null;
  const type = p?.event || p?.type;
  return typeof type === "string" && type ? type : "unknown";
}

/**
 * What Tremendous actually sends (seen in the sandbox, 2026-12-09):
 *   { uuid, event, payload: { meta: <the order or the reward>, resource: { id, type } }, created_utc }
 * `type` is "orders" or "rewards". An ORDERS.* event's meta is the order (with
 * `external_id` and `rewards`); a REWARDS.* event's meta can be empty, so the
 * resource id is the only link. The older `payload.order` / `payload.reward`
 * shapes are still read.
 */
interface Payload {
  event?: string;
  type?: string;
  resource?: { type?: string; id?: string };
  payload?: PayloadBody;
  data?: PayloadBody;
}
interface PayloadBody {
  meta?: unknown;
  order?: RemoteOrder;
  reward?: { id?: string; order_id?: string; order?: RemoteOrder; delivery?: { meta?: { failure_reason?: string } } };
  resource?: { type?: string; id?: string };
}

export type WebhookHandled = { status: "order_not_found" } | { status: "applied"; outcome: StatusOutcome };

/**
 * Applies one webhook event to the matching order. The order is found by
 * Tremendous order id, reward id, or the external id we generated (so an
 * event that beats our own "save the real id" step still matches, and fills
 * the id in). Events we don't track, and events for orders we don't have,
 * change nothing. A change the order's status doesn't allow (a late
 * ORDERS.CREATED after approval) is ignored, which also makes replays safe:
 * `outcome.changed` is true only the first time, so send emails and sockets
 * only then.
 */
export async function handleWebhookEvent(payload: unknown, db: PrismaClient = prisma): Promise<WebhookHandled> {
  const p = (payload ?? {}) as Payload;
  const event = p.event || p.type || "unknown";
  const data = p.payload ?? p.data ?? {};
  const resource = data.resource ?? p.resource;
  const resourceType = resource?.type?.toLowerCase() ?? "";
  const meta = data.meta && typeof data.meta === "object" ? data.meta : undefined;
  const remoteOrder = data.order ?? data.reward?.order ?? (resourceType.startsWith("order") ? (meta as RemoteOrder | undefined) : undefined);
  const remoteReward = data.reward ?? (resourceType.startsWith("reward") ? (meta as PayloadBody["reward"]) : undefined);

  const orderId = remoteOrder?.id ?? remoteReward?.order_id ?? (resourceType.startsWith("order") ? resource?.id : undefined);
  const rewardId = remoteReward?.id ?? (resourceType.startsWith("reward") ? resource?.id : undefined) ?? remoteOrder?.rewards?.[0]?.id;
  const externalId = remoteOrder?.external_id;

  const or: Prisma.TremendousOrderWhereInput[] = [];
  if (orderId) or.push({ tremendousOrderId: orderId });
  if (rewardId) or.push({ tremendousRewardId: rewardId });
  if (externalId) or.push({ externalId });
  const local = or.length > 0 ? await db.tremendousOrder.findFirst({ where: { OR: or } }) : null;
  if (!local) {
    console.warn(`[tremendous] webhook ${event}: no matching order (order ${orderId ?? "-"}, reward ${rewardId ?? "-"}, external ${externalId ?? "-"})`);
    return { status: "order_not_found" };
  }

  const ids: Prisma.TremendousOrderUncheckedUpdateInput = {};
  if (orderId && local.tremendousOrderId.startsWith("pending:")) ids.tremendousOrderId = orderId;
  if (rewardId && !local.tremendousRewardId) ids.tremendousRewardId = rewardId;

  // ORDERS.CREATED fires whatever state the order starts in: an account without an
  // approval step creates it already executed. Read the state from the order in the
  // event when there is one; the event name alone would say "pending approval".
  const next = event === "ORDERS.CREATED" && remoteOrder ? (mapOrderPayloadToStatus(remoteOrder) ?? mapEventToStatus(event)) : mapEventToStatus(event);

  const outcome = await db.$transaction((tx) =>
    applyOrderStatus(tx, local.id, next, {
      data: ids,
      webhook: { event, at: new Date() },
      failedReason: remoteReward?.delivery?.meta?.failure_reason ?? remoteOrder?.failure_reason ?? event,
    }),
  );
  return { status: "applied", outcome };
}

export type RecordedWebhook =
  | { status: "duplicate"; event: TremendousWebhookEvent }
  | { status: "processed"; event: TremendousWebhookEvent; handled: WebhookHandled }
  | { status: "failed"; event: TremendousWebhookEvent; error: string };

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function processEvent(event: TremendousWebhookEvent, db: PrismaClient): Promise<Exclude<RecordedWebhook, { status: "duplicate" }>> {
  try {
    const handled = await handleWebhookEvent(event.payload, db);
    const done = await db.tremendousWebhookEvent.update({
      where: { id: event.id },
      data: { processedAt: new Date(), failedAt: null, failedError: null },
    });
    return { status: "processed", event: done, handled };
  } catch (error) {
    const message = (error as Error).message ?? String(error);
    const failed = await db.tremendousWebhookEvent.update({
      where: { id: event.id },
      data: { failedAt: new Date(), failedError: message.slice(0, 1000) },
    });
    return { status: "failed", event: failed, error: message };
  }
}

/**
 * Stores the event, then processes it. The event is stored first, and a
 * storage error is thrown to the caller (the route answers 500, so Tremendous
 * retries); laneta-server answered 200 before storing, so a database error
 * lost the event for good. An event id seen before is a duplicate only if it
 * was processed; one stored but never finished (a crash, a failed run) is
 * processed again when Tremendous retries it.
 */
export async function recordAndProcessWebhook(
  input: { eventId: string; eventType: string; payload: unknown },
  db: PrismaClient = prisma,
): Promise<RecordedWebhook> {
  let row: TremendousWebhookEvent;
  try {
    row = await db.tremendousWebhookEvent.create({
      data: { eventId: input.eventId, eventType: input.eventType, payload: input.payload as Prisma.InputJsonValue },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await db.tremendousWebhookEvent.findUniqueOrThrow({ where: { eventId: input.eventId } });
    if (existing.processedAt) return { status: "duplicate", event: existing };
    row = existing;
  }
  return processEvent(row, db);
}

/** Re-runs a stored event (the admin's replay button). Throws a 404 for an unknown id and a 500 if it fails again. */
export async function replayWebhookEvent(id: string, db: PrismaClient = prisma) {
  const event = await db.tremendousWebhookEvent.findUnique({ where: { id } });
  if (!event) throw new TremendousError("Webhook event not found", 404);
  const result = await processEvent(event, db);
  if (result.status === "failed") throw new TremendousError(`Replay failed: ${result.error}`, 500);
  return result;
}

/** Recent stored events for the admin screen (newest first, at most 100), optionally only failed, processed or pending ones. */
export async function listWebhookEvents(status?: string | null, db: PrismaClient = prisma): Promise<TremendousWebhookEvent[]> {
  const where: Prisma.TremendousWebhookEventWhereInput =
    status === "failed"
      ? { failedAt: { not: null } }
      : status === "processed"
        ? { processedAt: { not: null } }
        : status === "pending"
          ? { processedAt: null, failedAt: null }
          : {};
  return db.tremendousWebhookEvent.findMany({ where, orderBy: { receivedAt: "desc" }, take: 100 });
}
