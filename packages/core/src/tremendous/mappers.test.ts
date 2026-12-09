import { describe, expect, it } from "vitest";
import {
  canTransition,
  extractFailureReason,
  extractOrderDisplayFields,
  isOrderStale,
  mapEventToStatus,
  mapOrderPayloadToStatus,
} from "./mappers";

describe("mapEventToStatus", () => {
  it.each([
    ["ORDERS.CREATED", "pending_approval"],
    ["ORDERS.APPROVED", "approved"],
    ["ORDERS.CANCELED", "canceled"],
    ["REWARDS.CANCELED", "canceled"],
    ["ORDERS.FAILED", "order_failed"],
    ["REWARDS.DELIVERY.SUCCEEDED", "delivered"],
    ["REWARDS.DELIVERY.FAILED", "delivery_failed"],
    ["REWARDS.FLAGGED", "flagged"],
  ])("%s → %s", (event, status) => {
    expect(mapEventToStatus(event)).toBe(status);
  });

  it("returns null for events we don't track and for non-strings", () => {
    expect(mapEventToStatus("TOPUPS.CREATED")).toBeNull();
    expect(mapEventToStatus("FUNDING_SOURCES.UPDATED")).toBeNull();
    expect(mapEventToStatus(undefined)).toBeNull();
    expect(mapEventToStatus(42)).toBeNull();
  });
});

describe("mapOrderPayloadToStatus", () => {
  it("null for no order", () => {
    expect(mapOrderPayloadToStatus(null)).toBeNull();
    expect(mapOrderPayloadToStatus(undefined)).toBeNull();
  });

  it("a pending approval wins", () => {
    expect(mapOrderPayloadToStatus({ status: "EXECUTED", approval: { status: "pending" } })).toBe("pending_approval");
    expect(mapOrderPayloadToStatus({ approval: { status: "PENDING" } })).toBe("pending_approval");
  });

  it("a delivered reward beats the order status, in any letter case", () => {
    expect(mapOrderPayloadToStatus({ status: "EXECUTED", rewards: [{ delivery: { status: "SUCCEEDED" } }] })).toBe("delivered");
    expect(mapOrderPayloadToStatus({ status: "EXECUTED", rewards: [{ delivery: { status: "succeeded" } }] })).toBe("delivered");
    expect(mapOrderPayloadToStatus({ status: "EXECUTED", rewards: [{ delivery: { status: "Succeeded" } }] })).toBe("delivered");
  });

  it("any failed delivery is delivery_failed", () => {
    expect(mapOrderPayloadToStatus({ status: "EXECUTED", rewards: [{ delivery: { status: "SCHEDULED" } }, { delivery: { status: "failed" } }] })).toBe(
      "delivery_failed",
    );
  });

  it.each([
    ["executed", "approved"],
    ["APPROVED", "approved"],
    ["canceled", "canceled"],
    ["CANCELLED", "canceled"],
    ["FAILED", "order_failed"],
    ["PENDING", "pending_approval"],
    ["pending_approval", "pending_approval"],
    ["PENDING APPROVAL", "pending_approval"],
    ["PENDING INTERNAL PAYMENT APPROVAL", "pending_approval"],
  ])("order status %s → %s", (status, expected) => {
    expect(mapOrderPayloadToStatus({ status })).toBe(expected);
  });

  it("null for an unknown order status", () => {
    expect(mapOrderPayloadToStatus({ status: "WEIRD" })).toBeNull();
    expect(mapOrderPayloadToStatus({ status: "CART" })).toBeNull();
    expect(mapOrderPayloadToStatus({})).toBeNull();
  });
});

describe("extractFailureReason", () => {
  it("prefers the reward's reason, then the order's", () => {
    expect(extractFailureReason({ failure_reason: "order", rewards: [{ delivery: { meta: { failure_reason: "bounced" } } }] })).toBe("bounced");
    expect(extractFailureReason({ failure_reason: "order" })).toBe("order");
    expect(extractFailureReason({})).toBeNull();
    expect(extractFailureReason(null)).toBeNull();
  });
});

describe("extractOrderDisplayFields", () => {
  it("reads the redeem link, costs and a dashboard link", () => {
    const fields = extractOrderDisplayFields(
      { rewards: [{ delivery: { link: "https://redeem" } }], payment: { subtotal: 100, fees: 2.5, total: 102.5 } },
      "ORD1",
    );
    expect(fields).toEqual({
      redeemUrl: "https://redeem",
      costSubtotal: 100,
      costFees: 2.5,
      costTotal: 102.5,
      dashboardUrl: "https://app.tremendous.com/orders/ORD1",
    });
  });

  it("falls back to the _cents fields and other link spots", () => {
    const fields = extractOrderDisplayFields({ rewards: [{ delivery: { meta: { url: "https://meta" } } }], payment: { total_cents: 10250 } }, null);
    expect(fields).toMatchObject({ redeemUrl: "https://meta", costTotal: 102.5, costSubtotal: null, dashboardUrl: null });
  });

  it("all null for no stored response", () => {
    expect(extractOrderDisplayFields(null, "ORD1")).toEqual({ redeemUrl: null, costSubtotal: null, costFees: null, costTotal: null, dashboardUrl: null });
  });
});

describe("isOrderStale", () => {
  const now = new Date("2026-04-28T12:00:00Z");
  const base = { createdAt: new Date("2026-04-28T11:00:00Z"), approvedAt: null, lastWebhookAt: null };
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

  it("creating is stale after 5 minutes", () => {
    expect(isOrderStale({ ...base, status: "creating", createdAt: minutesAgo(6) }, { now })).toBe(true);
    expect(isOrderStale({ ...base, status: "creating", createdAt: minutesAgo(4) }, { now })).toBe(false);
  });

  it("approved is stale after 15 minutes without a webhook (last webhook, else approval, else creation)", () => {
    expect(isOrderStale({ ...base, status: "approved", lastWebhookAt: minutesAgo(16) }, { now })).toBe(true);
    expect(isOrderStale({ ...base, status: "approved", lastWebhookAt: minutesAgo(5), approvedAt: minutesAgo(60) }, { now })).toBe(false);
    expect(isOrderStale({ ...base, status: "approved", approvedAt: minutesAgo(20) }, { now })).toBe(true);
    expect(isOrderStale({ ...base, status: "approved", createdAt: minutesAgo(10) }, { now })).toBe(false);
  });

  it("other statuses are never stale", () => {
    expect(isOrderStale({ ...base, status: "pending_approval", createdAt: minutesAgo(5000) }, { now })).toBe(false);
    expect(isOrderStale({ ...base, status: "delivered", createdAt: minutesAgo(5000) }, { now })).toBe(false);
  });
});

describe("canTransition", () => {
  it("never moves backwards or out of a final state", () => {
    expect(canTransition("approved", "pending_approval")).toBe(false);
    expect(canTransition("delivered", "pending_approval")).toBe(false);
    expect(canTransition("delivered", "canceled")).toBe(false);
    expect(canTransition("canceled", "approved")).toBe(false);
    expect(canTransition("order_failed", "delivered")).toBe(false);
    expect(canTransition("pending_approval", "creating")).toBe(false);
  });

  it("allows the forward moves, a retried delivery and a cleared flag", () => {
    expect(canTransition("creating", "pending_approval")).toBe(true);
    expect(canTransition("pending_approval", "approved")).toBe(true);
    expect(canTransition("approved", "delivered")).toBe(true);
    expect(canTransition("delivery_failed", "delivered")).toBe(true);
    expect(canTransition("flagged", "approved")).toBe(true);
  });
});
