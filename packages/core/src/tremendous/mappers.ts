import type { TremendousOrderStatus } from "@laneta/db";

/** Webhook event → local status. Events we don't track map to null (only the last-event fields are recorded). */
const EVENT_STATUS: Record<string, TremendousOrderStatus> = {
  "ORDERS.CREATED": "pending_approval",
  "ORDERS.APPROVED": "approved",
  "ORDERS.CANCELED": "canceled",
  "REWARDS.CANCELED": "canceled",
  "ORDERS.FAILED": "order_failed",
  "REWARDS.DELIVERY.SUCCEEDED": "delivered",
  "REWARDS.DELIVERY.FAILED": "delivery_failed",
  "REWARDS.FLAGGED": "flagged",
};

export function mapEventToStatus(event: unknown): TremendousOrderStatus | null {
  return typeof event === "string" ? (EVENT_STATUS[event] ?? null) : null;
}

interface RemoteReward {
  id?: string;
  order_id?: string;
  delivery?: { status?: string; link?: string; url?: string; scheduled_date?: string; meta?: { url?: string; scheduled_date?: string; failure_reason?: string } };
}

export interface RemoteOrder {
  id?: string;
  external_id?: string;
  status?: string;
  failure_reason?: string;
  approval?: { id?: string; status?: string } | null;
  rewards?: RemoteReward[];
  payment?: Record<string, unknown>;
}

function deliveryStates(order: RemoteOrder): string[] {
  return (order.rewards ?? []).map((r) => String(r.delivery?.status ?? "").toUpperCase());
}

/**
 * The local status for an order payload, in this order: a pending approval,
 * a delivered reward, a failed delivery, then the order's own status.
 * (laneta-server matched the delivery states in two exact spellings only.)
 */
export function mapOrderPayloadToStatus(order: RemoteOrder | null | undefined): TremendousOrderStatus | null {
  if (!order) return null;
  if (String(order.approval?.status ?? "").toLowerCase() === "pending") return "pending_approval";
  const delivery = deliveryStates(order);
  if (delivery.includes("SUCCEEDED")) return "delivered";
  if (delivery.includes("FAILED")) return "delivery_failed";
  switch (String(order.status ?? "").toUpperCase()) {
    case "EXECUTED":
    case "APPROVED":
      return "approved";
    case "CANCELED":
    case "CANCELLED":
      return "canceled";
    case "FAILED":
      return "order_failed";
    case "PENDING":
    case "PENDING_APPROVAL":
    case "PENDING APPROVAL":
    case "PENDING INTERNAL PAYMENT APPROVAL":
      return "pending_approval";
    default:
      return null;
  }
}

export function extractFailureReason(order: RemoteOrder | null | undefined): string | null {
  if (!order) return null;
  for (const reward of order.rewards ?? []) {
    const reason = reward.delivery?.meta?.failure_reason;
    if (reason) return reason;
  }
  return order.failure_reason ?? null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** What the admin screen shows from the stored create response: redeem link, cost and a dashboard link. */
export function extractOrderDisplayFields(raw: unknown, tremendousOrderId: string | null) {
  const empty = { redeemUrl: null, costSubtotal: null, costFees: null, costTotal: null, dashboardUrl: null };
  if (!raw || typeof raw !== "object") return empty;
  const order = raw as RemoteOrder;
  const delivery = order.rewards?.[0]?.delivery;
  const payment = (order.payment ?? {}) as Record<string, unknown>;
  const cost = (key: string) => num(payment[key]) ?? (num(payment[`${key}_cents`]) === null ? null : num(payment[`${key}_cents`])! / 100);
  return {
    redeemUrl: delivery?.link ?? delivery?.url ?? delivery?.meta?.url ?? null,
    costSubtotal: cost("subtotal"),
    costFees: cost("fees"),
    costTotal: cost("total"),
    dashboardUrl: tremendousOrderId ? `https://app.tremendous.com/orders/${tremendousOrderId}` : null,
  };
}

export const STUCK_CREATING_MS = 5 * 60_000;
export const STUCK_PENDING_APPROVAL_MS = 24 * 3_600_000;
export const STUCK_APPROVED_MS = 15 * 60_000;

/** An order the admin screen should flag: `creating` over 5 minutes, or `approved` with no webhook for 15. */
export function isOrderStale(
  order: { status: TremendousOrderStatus; createdAt: Date; approvedAt: Date | null; lastWebhookAt: Date | null },
  { now = new Date() }: { now?: Date } = {},
): boolean {
  if (order.status === "creating") return now.getTime() - order.createdAt.getTime() > STUCK_CREATING_MS;
  if (order.status === "approved") {
    const last = order.lastWebhookAt ?? order.approvedAt ?? order.createdAt;
    return now.getTime() - last.getTime() > STUCK_APPROVED_MS;
  }
  return false;
}

/**
 * Which status changes a webhook or sync may make. laneta-server applied
 * whatever arrived last, so a late ORDERS.CREATED could move an approved
 * order back to pending_approval and a repeated event could undo a delivery.
 * Final states (delivered, canceled, order_failed) never change; a failed
 * delivery can still succeed on a retry; a flag can be cleared.
 */
const ALLOWED: Record<TremendousOrderStatus, readonly TremendousOrderStatus[]> = {
  creating: ["pending_approval", "approved", "delivered", "delivery_failed", "canceled", "order_failed", "flagged"],
  pending_approval: ["approved", "delivered", "delivery_failed", "canceled", "order_failed", "flagged"],
  approved: ["delivered", "delivery_failed", "canceled", "order_failed", "flagged"],
  flagged: ["approved", "delivered", "delivery_failed", "canceled", "order_failed"],
  delivery_failed: ["delivered", "canceled"],
  delivered: [],
  canceled: [],
  order_failed: [],
};

export function canTransition(from: TremendousOrderStatus, to: TremendousOrderStatus): boolean {
  return ALLOWED[from].includes(to);
}
