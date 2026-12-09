import { randomUUID } from "node:crypto";
import { Prisma, prisma, type PrismaClient, type TremendousOrder, type TremendousOrderStatus } from "@laneta/db";
import type { Tx } from "../rewards/points";
import { getTremendousClient, TremendousApiError, type TremendousClient } from "./client";
import { getTremendousConfig } from "./config";
import { TremendousError } from "./errors";
import {
  extractFailureReason,
  extractOrderDisplayFields,
  isOrderStale,
  mapOrderPayloadToStatus,
  STUCK_APPROVED_MS,
  STUCK_CREATING_MS,
  STUCK_PENDING_APPROVAL_MS,
  type RemoteOrder,
} from "./mappers";
import { applyOrderStatus, resetStationToAvailable, type ClaimInfo, type StatusOutcome } from "./status";

/** Rewards are paid in whole Mexican pesos. */
export const ORDER_CURRENCY = "MXN";
/** The funding balance must cover the amount plus this margin (Tremendous can add fees). */
const BALANCE_MARGIN = 1.05;
const BALANCE_CACHE_MS = 60_000;
const NOTES_MAX = 4000;
const MANUAL_REASON_MAX = 1000;

export interface Deps {
  db?: PrismaClient;
  client?: TremendousClient;
}

function resolve(deps: Deps) {
  return { db: deps.db ?? prisma, client: deps.client ?? getTremendousClient() };
}

/** A failed Tremendous call as the error the API layer answers with. */
function upstreamError(action: string, error: unknown, statusOverride?: (status: number) => number): TremendousError {
  if (error instanceof TremendousError) return error;
  if (error instanceof TremendousApiError) {
    return new TremendousError(`Tremendous ${action} failed (${error.status}): ${error.message}`, statusOverride?.(error.status) ?? 502, error.body);
  }
  return new TremendousError(`Tremendous ${action} failed: ${(error as Error).message}`, 502);
}

// ---------------------------------------------------------------- amounts

/** 1 point = 1 MXN. Points are decimals now but an order's amount is whole pesos, so round up. */
export function toWholeAmount(points: Prisma.Decimal): number {
  return points.toDecimalPlaces(0, Prisma.Decimal.ROUND_UP).toNumber();
}

/** A reward must be a whole number of pesos, at least 1 and at most TREMENDOUS_MAX_AMOUNT. */
export function validateAmount(amount: unknown, max = getTremendousConfig().maxAmount): number {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 1) {
    throw new TremendousError(`Invalid reward amount: ${String(amount)}`, 400);
  }
  if (!Number.isInteger(amount)) throw new TremendousError(`Invalid reward amount: ${amount} (whole pesos only)`, 400);
  if (amount > max) throw new TremendousError(`Reward amount ${amount} exceeds configured maximum ${max}`, 400);
  return amount;
}

// ---------------------------------------------------------------- balance

export interface Balance {
  availableCents: number;
  /** Null when Tremendous doesn't say (laneta-server assumed USD). */
  currency: string | null;
  lowBalance: boolean;
  method: string | null;
}

let balanceCache: { at: number; value: Balance } | null = null;

export function clearBalanceCache(): void {
  balanceCache = null;
}

/** The funding source's available balance. Cached for 60 seconds. */
export async function getBalance(deps: Deps = {}): Promise<Balance> {
  const { client } = resolve(deps);
  if (balanceCache && Date.now() - balanceCache.at < BALANCE_CACHE_MS) return balanceCache.value;
  const config = getTremendousConfig();
  let response: { funding_source?: { method?: string; meta?: Record<string, unknown> } };
  try {
    response = await client.get(`/funding_sources/${config.fundingSourceId}`, "balance");
  } catch (error) {
    throw upstreamError("balance lookup", error);
  }
  const source = response.funding_source;
  const meta = source?.meta ?? {};
  const availableCents =
    typeof meta.available_cents === "number"
      ? meta.available_cents
      : typeof meta.available === "number"
        ? Math.round(meta.available * 100)
        : 0;
  const value: Balance = {
    availableCents,
    currency: typeof meta.currency_code === "string" ? meta.currency_code : null,
    lowBalance: availableCents < config.lowBalanceCents,
    method: source?.method ?? null,
  };
  balanceCache = { at: Date.now(), value };
  return value;
}

/**
 * Fails with 402 when the balance can't cover the amount plus 5%. A lookup
 * that fails is skipped (Tremendous refuses an unfunded order itself, with
 * the same 402). A balance in another currency than the order's (a USD
 * funding source paying MXN rewards, which Tremendous converts) can't be
 * compared with the amount, so the check is skipped and Tremendous decides.
 * laneta-server compared MXN amounts to a balance it assumed was USD.
 * Never call this inside a database transaction: it can wait on the network.
 */
export async function ensureSufficientBalance(amount: number, deps: Deps = {}): Promise<void> {
  let balance: Balance;
  try {
    balance = await getBalance(deps);
  } catch (error) {
    console.warn(`[tremendous] balance check skipped: ${(error as Error).message}`);
    return;
  }
  if (balance.currency === null) return;
  if (balance.currency !== ORDER_CURRENCY) {
    console.warn(`[tremendous] balance check skipped: the funding source is in ${balance.currency}, rewards are paid in ${ORDER_CURRENCY}`);
    return;
  }
  const requiredCents = Math.ceil(amount * 100 * BALANCE_MARGIN);
  if (balance.availableCents < requiredCents) {
    throw new TremendousError(
      `Insufficient Tremendous balance: needed ~${requiredCents / 100} ${ORDER_CURRENCY}, have ${balance.availableCents / 100}`,
      402,
    );
  }
}

// ---------------------------------------------------------------- helpers

async function lockUserStation(tx: Tx, userStationId: string): Promise<void> {
  await tx.$executeRaw`SELECT id FROM "UserStation" WHERE id = ${userStationId} FOR UPDATE`;
}

const claimInclude = { station: true, user: true, tremendousOrder: true } satisfies Prisma.UserStationInclude;

function notFound(): TremendousError {
  return new TremendousError("User station not found", 404);
}

// ---------------------------------------------------------------- create

export interface CreateOrderResult {
  order: TremendousOrder;
  /** False when the claim already had an order past `creating` and nothing was sent. */
  created: boolean;
  outcome: StatusOutcome | null;
}

/**
 * Approve-claim: creates the Tremendous order for a claimed station.
 *
 * 1. Under a lock on the station, the order row is inserted as `creating`
 *    with a fresh external id (or the existing `creating` row is resumed).
 * 2. Tremendous is called with that external id, so a retry or a second click
 *    can't pay twice. A failure leaves the row `creating` for the next try.
 * 3. The row is updated from the response (usually `pending_approval`).
 *
 * The balance check runs before the lock: laneta-server made the call inside
 * its transaction, and a cold cache could hold the lock for most of a minute.
 * The caller sends the admin socket event, using `outcome`.
 */
export async function createOrderForClaim(userStationId: string, adminId: string, deps: Deps = {}): Promise<CreateOrderResult> {
  const { db, client } = resolve(deps);
  const config = getTremendousConfig();

  const preview = await db.userStation.findUnique({ where: { id: userStationId }, include: claimInclude });
  if (!preview) throw notFound();
  if (preview.status !== "claimed") throw new TremendousError(`Cannot approve-claim station with status: ${preview.status}`, 400);
  if (preview.tremendousOrder && preview.tremendousOrder.status !== "creating") {
    return { order: preview.tremendousOrder, created: false, outcome: null };
  }
  if (!preview.tremendousOrder) {
    const amount = validateAmount(toWholeAmount(preview.station.pointsRequired), config.maxAmount);
    await ensureSufficientBalance(amount, deps);
  }

  const reserved = await db.$transaction(async (tx) => {
    await lockUserStation(tx, userStationId);
    const locked = await tx.userStation.findUnique({ where: { id: userStationId }, include: claimInclude });
    if (!locked) throw notFound();
    if (locked.status !== "claimed") throw new TremendousError(`Cannot approve-claim station with status: ${locked.status}`, 400);
    if (locked.tremendousOrder) return locked.tremendousOrder;

    const amount = validateAmount(toWholeAmount(locked.station.pointsRequired), config.maxAmount);
    const externalId = randomUUID();
    const email = locked.user.email;
    return tx.tremendousOrder.create({
      data: {
        sourceType: "station_claim",
        userStationId,
        userId: locked.userId,
        // The real id arrives with Tremendous's answer; the column is unique and required.
        tremendousOrderId: `pending:${externalId}`,
        externalId,
        status: "creating",
        fundingSourceId: config.fundingSourceId,
        campaignId: config.campaignId,
        amount,
        currency: ORDER_CURRENCY,
        recipientEmail: email,
        recipientName: `${locked.user.firstName} ${locked.user.lastName}`.trim() || email,
        deliveryMethod: config.deliveryMethod,
        createdByAdminId: adminId,
      },
    });
  });
  if (reserved.status !== "creating") return { order: reserved, created: false, outcome: null };

  let remote: RemoteOrder | undefined;
  try {
    const response = await client.post<{ order?: RemoteOrder }>(
      "/orders",
      {
        external_id: reserved.externalId,
        payment: { funding_source_id: reserved.fundingSourceId },
        reward: {
          campaign_id: reserved.campaignId,
          recipient: { name: reserved.recipientName || reserved.recipientEmail, email: reserved.recipientEmail },
          value: { denomination: reserved.amount, currency_code: reserved.currency },
          delivery: { method: reserved.deliveryMethod },
        },
      },
      "create-order",
    );
    remote = response.order;
  } catch (error) {
    throw upstreamError("create order", error, (status) => (status === 402 ? 402 : 502));
  }
  if (!remote?.id) throw new TremendousError("Tremendous create order returned no order id", 502);

  const reward = remote.rewards?.[0];
  const approvalId = remote.approval?.id ?? null;
  const scheduled = reward?.delivery?.meta?.scheduled_date ?? reward?.delivery?.scheduled_date;
  const estimated = scheduled ? new Date(scheduled) : null;
  const status: TremendousOrderStatus = mapOrderPayloadToStatus(remote) ?? (approvalId ? "pending_approval" : "approved");

  const outcome = await db.$transaction((tx) =>
    applyOrderStatus(tx, reserved.id, status, {
      data: {
        tremendousOrderId: remote.id,
        tremendousRewardId: reward?.id ?? null,
        approvalId,
        estimatedDeliveryAt: estimated && !Number.isNaN(estimated.getTime()) ? estimated : null,
        rawCreateResponse: remote as Prisma.InputJsonValue,
      },
    }),
  );
  return { order: outcome.order, created: true, outcome };
}

// ---------------------------------------------------------------- approve / reject

/**
 * Approve-send: approves the order's pending approval at Tremendous, which
 * then delivers the card. The approval call is idempotent at Tremendous, so
 * two admins clicking together are safe; the second finds the order already
 * approved and changes nothing.
 */
export async function approveSend(userStationId: string, adminId: string, deps: Deps = {}): Promise<StatusOutcome> {
  const { db, client } = resolve(deps);
  getTremendousConfig();
  const order = await db.tremendousOrder.findUnique({ where: { userStationId } });
  if (!order) throw new TremendousError("No Tremendous order found for this claim", 404);
  if (order.status !== "pending_approval") throw new TremendousError(`Cannot approve-send order with status: ${order.status}`, 400);
  if (!order.approvalId) throw new TremendousError("Order has no approval to send", 400);

  try {
    await client.post(`/order_approvals/${order.approvalId}/approve`, {}, "approve-order");
  } catch (error) {
    throw upstreamError("approve order", error);
  }
  return db.$transaction((tx) =>
    applyOrderStatus(tx, order.id, "approved", { dataOnChange: { approvedByAdminId: adminId, approvedAt: new Date() } }),
  );
}

const REJECTABLE: readonly TremendousOrderStatus[] = ["pending_approval", "delivery_failed"];

export interface RejectResult {
  userStation: Awaited<ReturnType<typeof loadStation>>;
  tremendousOrderId: string | null;
  claim: ClaimInfo;
}

async function loadStation(tx: Tx | PrismaClient, id: string) {
  return tx.userStation.findUniqueOrThrow({ where: { id }, include: { station: true } });
}

function rejectBlock(order: TremendousOrder): TremendousError {
  if (order.status === "creating") {
    return new TremendousError("The order is still being created; approve-claim again or wait for the sync, then reject", 400);
  }
  return new TremendousError(`Cannot reject an order that is already ${order.status}`, 400);
}

/**
 * Rejects a claim: cancels the order (rejecting the pending approval at
 * Tremendous, best effort) and hands the station back to the player as
 * available again, with the reason. Points are not touched (laneta-server
 * never debited them either).
 *
 * Differences from laneta-server: the checks and the writes happen under a
 * lock, so a webhook or an approval arriving at the same moment can't be
 * overwritten; only a `claimed` station can be rejected (a fulfilled one used
 * to be flipped back to available); an order whose delivery failed can be
 * rejected too, since nothing else frees the station.
 */
export async function rejectClaim(userStationId: string, adminId: string, reason: string, deps: Deps = {}): Promise<RejectResult> {
  const { db, client } = resolve(deps);
  console.warn(`[tremendous] claim ${userStationId} rejected by admin ${adminId}`);
  const why = reason.trim() || "Admin rejection";

  const preview = await db.userStation.findUnique({ where: { id: userStationId }, include: claimInclude });
  if (!preview) throw notFound();
  const previewOrder = preview.tremendousOrder;
  if (previewOrder && !REJECTABLE.includes(previewOrder.status)) throw rejectBlock(previewOrder);

  if (previewOrder?.status === "pending_approval" && previewOrder.approvalId) {
    try {
      await client.post(`/order_approvals/${previewOrder.approvalId}/reject`, {}, "reject-order");
    } catch (error) {
      console.warn(`[tremendous] reject approval for order ${previewOrder.id} failed, canceling locally anyway: ${(error as Error).message}`);
    }
  }

  return db.$transaction(async (tx) => {
    await lockUserStation(tx, userStationId);
    const locked = await tx.userStation.findUnique({ where: { id: userStationId }, include: claimInclude });
    if (!locked) throw notFound();
    if (locked.status !== "claimed") throw new TremendousError(`Cannot reject a claim with status: ${locked.status}`, 400);
    const order = locked.tremendousOrder;
    if (order && !REJECTABLE.includes(order.status)) throw rejectBlock(order);

    const claim: ClaimInfo = {
      userStationId,
      userId: locked.userId,
      clerkId: locked.user.clerkId,
      email: locked.user.email,
      firstName: locked.user.firstName,
      stationId: locked.stationId,
      stationName: locked.station.name,
      prizeName: locked.station.prizeName,
    };
    if (order) {
      const outcome = await applyOrderStatus(tx, order.id, "canceled", { failedReason: why, rejectionReason: why });
      if (!outcome.changed) throw rejectBlock(outcome.order);
    } else {
      await resetStationToAvailable(tx, userStationId, why);
    }
    return { userStation: await loadStation(tx, userStationId), tremendousOrderId: order?.tremendousOrderId ?? null, claim };
  });
}

// ---------------------------------------------------------------- sync

/**
 * Re-reads an order at Tremendous and applies what it says, with the same
 * effects as a webhook (a missed delivered event now fulfils the station).
 * Null when the order is unknown here, still `creating` (no Tremendous id
 * yet), or Tremendous's state doesn't map to one of ours.
 */
export async function syncOrderStatus(tremendousOrderId: string, deps: Deps = {}): Promise<StatusOutcome | null> {
  const { db, client } = resolve(deps);
  getTremendousConfig();
  if (tremendousOrderId.startsWith("pending:")) return null;
  const local = await db.tremendousOrder.findUnique({ where: { tremendousOrderId } });
  if (!local) return null;

  let remote: RemoteOrder | undefined;
  try {
    remote = (await client.get<{ order?: RemoteOrder }>(`/orders/${tremendousOrderId}`, "sync-order")).order;
  } catch (error) {
    throw upstreamError("order sync", error);
  }
  const mapped = mapOrderPayloadToStatus(remote);
  if (!mapped) return null;
  return db.$transaction((tx) =>
    applyOrderStatus(tx, local.id, mapped, {
      data: { rawCreateResponse: remote as Prisma.InputJsonValue },
      failedReason: extractFailureReason(remote),
    }),
  );
}

// ---------------------------------------------------------------- admin helpers

export function decorateOrder<T extends TremendousOrder>(order: T, now = new Date()) {
  return {
    ...order,
    ...extractOrderDisplayFields(order.rawCreateResponse, order.tremendousOrderId.startsWith("pending:") ? null : order.tremendousOrderId),
    isStale: isOrderStale(order, { now }),
  };
}

export async function getOrderForClaim(userStationId: string, deps: Deps = {}) {
  const { db } = resolve(deps);
  const order = await db.tremendousOrder.findUnique({ where: { userStationId } });
  return order ? decorateOrder(order) : null;
}

export async function updateAdminNotes(userStationId: string, notes: unknown, deps: Deps = {}) {
  const { db } = resolve(deps);
  const order = await db.tremendousOrder.findUnique({ where: { userStationId } });
  if (!order) throw new TremendousError("No Tremendous order for this claim", 404);
  const updated = await db.tremendousOrder.update({
    where: { id: order.id },
    data: { adminNotes: notes === null || notes === undefined ? null : String(notes).slice(0, NOTES_MAX) },
  });
  return decorateOrder(updated);
}

const MANUALLY_DELIVERABLE: readonly TremendousOrderStatus[] = ["approved", "delivery_failed", "flagged"];

/**
 * An admin closes an order by hand, e.g. after sending the card some other
 * way: the order becomes delivered (with who and why) and the station
 * fulfilled, in one transaction. laneta-server also allowed `creating` and
 * `pending_approval` here (nothing had been sent yet) and wrote the order
 * and station separately. Works with the integration switched off, so
 * orders in flight can still be closed.
 */
export async function markDeliveredManually(userStationId: string, adminId: string, reason: unknown, deps: Deps = {}): Promise<StatusOutcome> {
  const { db } = resolve(deps);
  const text = typeof reason === "string" ? reason.trim() : "";
  if (!text) throw new TremendousError("A reason is required to mark an order delivered", 400);

  const order = await db.tremendousOrder.findUnique({ where: { userStationId } });
  if (!order) throw new TremendousError("No Tremendous order found for this claim", 404);

  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "TremendousOrder" WHERE id = ${order.id} FOR UPDATE`;
    const current = await tx.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } });
    if (current.status === "delivered") throw new TremendousError("Order is already delivered", 400);
    if (!MANUALLY_DELIVERABLE.includes(current.status)) throw new TremendousError(`Cannot mark delivered: order is ${current.status}`, 400);
    console.warn(`[tremendous] order ${current.id} marked delivered by admin ${adminId}: ${text.slice(0, 200)}`);
    return applyOrderStatus(tx, order.id, "delivered", {
      dataOnChange: { manuallyMarkedAt: new Date(), manuallyMarkedBy: adminId, manualOverrideReason: text.slice(0, MANUAL_REASON_MAX) },
    });
  });
}

/**
 * Orders the sweep should re-sync: `creating` over 5 minutes, `pending_approval`
 * over 24 hours (an admin hasn't acted), `approved` over 15 minutes without a
 * webhook. Oldest first, at most 200.
 */
export async function findStuckOrders({ now = new Date() }: { now?: Date } = {}, deps: Deps = {}) {
  const { db } = resolve(deps);
  const ago = (ms: number) => new Date(now.getTime() - ms);
  return db.tremendousOrder.findMany({
    where: {
      OR: [
        { status: "creating", createdAt: { lt: ago(STUCK_CREATING_MS) } },
        { status: "pending_approval", createdAt: { lt: ago(STUCK_PENDING_APPROVAL_MS) } },
        {
          status: "approved",
          OR: [
            { lastWebhookAt: null, approvedAt: { lt: ago(STUCK_APPROVED_MS) } },
            { lastWebhookAt: { lt: ago(STUCK_APPROVED_MS) } },
          ],
        },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
}
