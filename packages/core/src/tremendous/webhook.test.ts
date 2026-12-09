import { createHmac } from "node:crypto";
import type { Prisma } from "@laneta/db";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleWebhookEvent,
  listWebhookEvents,
  recordAndProcessWebhook,
  replayWebhookEvent,
  SIGNATURE_HEADER,
  verifyWebhookSignature,
  webhookEventId,
  webhookEventType,
} from "./webhook";
import { claimedStation, cleanup, clearEnv, db, makeOrder, newTrackedUser, setEnv, trackEvent } from "./test-utils";

beforeEach(() => {
  setEnv();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  clearEnv();
  await cleanup();
});
afterAll(() => db.$disconnect());

const orderRow = (id: string) => db.tremendousOrder.findUniqueOrThrow({ where: { id } });
const stationRow = (id: string) => db.userStation.findUniqueOrThrow({ where: { id } });

async function setup(status: Parameters<typeof makeOrder>[0]["status"] = "approved", extra: Partial<Parameters<typeof makeOrder>[0]> = {}) {
  const [player, admin] = await Promise.all([newTrackedUser(), newTrackedUser()]);
  const station = await claimedStation(player.id);
  const order = await makeOrder({ userId: player.id, adminId: admin.id, status, userStationId: station.id, ...extra });
  return { player, admin, station, order };
}

const event = (type: string, body: Prisma.InputJsonObject): Prisma.InputJsonObject => ({ id: "evt", event: type, payload: body });

describe("signature", () => {
  const body = JSON.stringify({ event: "ORDERS.CREATED" });
  const sign = (raw: string, secret = "whsec-test") => `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

  it("accepts the right HMAC of the raw body", () => {
    expect(verifyWebhookSignature(body, sign(body))).toBe(true);
    expect(verifyWebhookSignature(Buffer.from(body), sign(body))).toBe(true);
  });

  it("rejects a wrong secret, a changed body, a missing or short header", () => {
    expect(verifyWebhookSignature(body, sign(body, "other"))).toBe(false);
    expect(verifyWebhookSignature(body + " ", sign(body))).toBe(false);
    expect(verifyWebhookSignature(body, undefined)).toBe(false);
    expect(verifyWebhookSignature(body, null)).toBe(false);
    expect(verifyWebhookSignature(body, "sha256=abc")).toBe(false);
    expect(verifyWebhookSignature(body, sign(body).replace("sha256=", ""))).toBe(false);
  });

  it("without a secret it is a 500, never a skipped check", () => {
    delete process.env.TREMENDOUS_WEBHOOK_SECRET;
    expect(() => verifyWebhookSignature(body, sign(body))).toThrowError(expect.objectContaining({ statusCode: 500 }));
  });

  it("the header name and the event id/type helpers", () => {
    expect(SIGNATURE_HEADER).toBe("tremendous-webhook-signature");
    expect(webhookEventId({ id: "evt_1" }, "raw")).toBe("evt_1");
    expect(webhookEventId({}, "raw")).toBe(webhookEventId(null, "raw"));
    expect(webhookEventId({}, "raw")).toMatch(/^[0-9a-f]{64}$/);
    expect(webhookEventType({ event: "A" })).toBe("A");
    expect(webhookEventType({ type: "B" })).toBe("B");
    expect(webhookEventType({})).toBe("unknown");
  });
});

describe("handleWebhookEvent", () => {
  it("delivered: the order is delivered and the station fulfilled together", async () => {
    const { station, order } = await setup("approved", { tremendousOrderId: "ORD_1" });
    const result = await handleWebhookEvent(event("REWARDS.DELIVERY.SUCCEEDED", { order: { id: "ORD_1" } }), db);
    expect(result).toMatchObject({ status: "applied", outcome: { changed: true, previousStatus: "approved", claim: { stationId: station.stationId } } });
    const saved = await orderRow(order.id);
    expect(saved).toMatchObject({ status: "delivered", lastWebhookEvent: "REWARDS.DELIVERY.SUCCEEDED" });
    expect(saved.deliveredAt).toBeInstanceOf(Date);
    expect(saved.lastWebhookAt).toBeInstanceOf(Date);
    expect(await stationRow(station.id)).toMatchObject({ status: "fulfilled" });
    expect((await stationRow(station.id)).fulfilledAt).toBeInstanceOf(Date);
  });

  it("the same event again changes nothing (so a replay sends no second email)", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_2" });
    const payload = event("REWARDS.DELIVERY.SUCCEEDED", { order: { id: "ORD_2" } });
    await handleWebhookEvent(payload, db);
    const again = await handleWebhookEvent(payload, db);
    expect(again).toMatchObject({ status: "applied", outcome: { changed: false } });
    expect((await orderRow(order.id)).status).toBe("delivered");
  });

  it("finds the order by reward id, or by the reward's order id, or by the resource", async () => {
    const a = await setup("approved", { tremendousRewardId: "REW_A" });
    await handleWebhookEvent(event("REWARDS.DELIVERY.SUCCEEDED", { reward: { id: "REW_A" } }), db);
    expect((await orderRow(a.order.id)).status).toBe("delivered");

    const b = await setup("approved", { tremendousOrderId: "ORD_B" });
    await handleWebhookEvent(event("REWARDS.DELIVERY.SUCCEEDED", { reward: { id: "REW_X", order_id: "ORD_B" } }), db);
    expect((await orderRow(b.order.id)).status).toBe("delivered");

    const c = await setup("approved", { tremendousOrderId: "ORD_C" });
    await handleWebhookEvent({ event: "ORDERS.CANCELED", payload: { resource: { type: "orders", id: "ORD_C" } } }, db);
    expect((await orderRow(c.order.id)).status).toBe("canceled");
  });

  it("an event that beats our own 'save the real id' step still matches by external id and fills the id in", async () => {
    const { order } = await setup("creating", { tremendousOrderId: "pending:ext-1", externalId: "ext-1" });
    await handleWebhookEvent(
      event("ORDERS.CREATED", { order: { id: "ORD_REAL", external_id: "ext-1", rewards: [] }, reward: { id: "REW_REAL" } }),
      db,
    );
    expect(await orderRow(order.id)).toMatchObject({ status: "pending_approval", tremendousOrderId: "ORD_REAL", tremendousRewardId: "REW_REAL" });
  });

  it("a late ORDERS.CREATED can't move an approved order back, but the event is still recorded", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_3" });
    const result = await handleWebhookEvent(event("ORDERS.CREATED", { order: { id: "ORD_3" } }), db);
    expect(result).toMatchObject({ outcome: { changed: false } });
    expect(await orderRow(order.id)).toMatchObject({ status: "approved", lastWebhookEvent: "ORDERS.CREATED" });
  });

  it("an event we don't track only records the last event", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_4" });
    await handleWebhookEvent(event("FUNDING_SOURCES.UPDATED", { order: { id: "ORD_4" } }), db);
    expect(await orderRow(order.id)).toMatchObject({ status: "approved", lastWebhookEvent: "FUNDING_SOURCES.UPDATED" });
  });

  it("an unknown order is reported and nothing throws", async () => {
    expect(await handleWebhookEvent(event("ORDERS.APPROVED", { order: { id: "NOPE" } }), db)).toEqual({ status: "order_not_found" });
    expect(await handleWebhookEvent({}, db)).toEqual({ status: "order_not_found" });
    expect(await handleWebhookEvent(null, db)).toEqual({ status: "order_not_found" });
  });

  it("delivery failed: the reason is stored, the order and the claim stay for an admin", async () => {
    const { station, order } = await setup("approved", { tremendousOrderId: "ORD_5" });
    await handleWebhookEvent(
      event("REWARDS.DELIVERY.FAILED", { order: { id: "ORD_5" }, reward: { delivery: { meta: { failure_reason: "invalid email" } } } }),
      db,
    );
    expect(await orderRow(order.id)).toMatchObject({ status: "delivery_failed", failedReason: "invalid email", userStationId: station.id });
    expect((await stationRow(station.id)).status).toBe("claimed");
  });

  it("without a reason from Tremendous, the failed reason is the event name", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_6" });
    await handleWebhookEvent(event("ORDERS.FAILED", { order: { id: "ORD_6" } }), db);
    expect((await orderRow(order.id)).failedReason).toBe("ORDERS.FAILED");
  });

  it.each(["ORDERS.CANCELED", "ORDERS.FAILED"])("%s: the order is detached and the station is the player's again", async (type) => {
    const { station, order } = await setup("pending_approval", { tremendousOrderId: "ORD_7" });
    const result = await handleWebhookEvent(event(type, { order: { id: "ORD_7" } }), db);
    expect(result).toMatchObject({ outcome: { changed: true, claim: { userStationId: station.id } } });
    expect(await orderRow(order.id)).toMatchObject({ userStationId: null });
    expect(await stationRow(station.id)).toMatchObject({ status: "available", claimedAt: null });
  });

  it("flagged keeps everything in place", async () => {
    const { station, order } = await setup("approved", { tremendousOrderId: "ORD_8" });
    await handleWebhookEvent(event("REWARDS.FLAGGED", { order: { id: "ORD_8" } }), db);
    expect(await orderRow(order.id)).toMatchObject({ status: "flagged", userStationId: station.id });
    expect((await stationRow(station.id)).status).toBe("claimed");
  });

  it("a retried delivery after a failed one succeeds", async () => {
    const { station, order } = await setup("delivery_failed", { tremendousOrderId: "ORD_9" });
    await handleWebhookEvent(event("REWARDS.DELIVERY.SUCCEEDED", { order: { id: "ORD_9" } }), db);
    expect((await orderRow(order.id)).status).toBe("delivered");
    expect((await stationRow(station.id)).status).toBe("fulfilled");
  });

  it("a delivered order stays delivered when a cancel arrives late", async () => {
    const { order } = await setup("delivered", { tremendousOrderId: "ORD_10" });
    const result = await handleWebhookEvent(event("ORDERS.CANCELED", { order: { id: "ORD_10" } }), db);
    expect(result).toMatchObject({ outcome: { changed: false } });
    expect((await orderRow(order.id)).status).toBe("delivered");
  });
});

// The shapes below are what Tremendous's sandbox really sent on 2026-12-09:
// { uuid, event, payload: { meta, resource: { id, type } }, created_utc }.
describe("real Tremendous payloads", () => {
  const realCreated = (over: { orderId: string; rewardId: string; externalId: string; status?: string; approval?: object }) => ({
    uuid: "ba729742-21e3-4965-9a32-0e8178cf1125",
    event: "ORDERS.CREATED",
    payload: {
      meta: {
        id: over.orderId,
        status: over.status ?? "EXECUTED",
        channel: "API",
        ...(over.approval ? { approval: over.approval } : {}),
        payment: { fees: 0, total: 5.05, discount: 0, subtotal: 5.05, currency_code: "USD" },
        rewards: [{ id: over.rewardId, value: { denomination: 100, currency_code: "MXN" }, delivery: { method: "EMAIL", status: "PENDING" }, order_id: over.orderId }],
        campaign_id: "KX3XKZ5DJJVD",
        external_id: over.externalId,
      },
      resource: { id: over.orderId, type: "orders" },
    },
    created_utc: "2026-12-09T14:02:59Z",
  });
  const realDelivered = (rewardId: string) => ({
    uuid: "3b1a3d29-3156-47b0-bd70-625f580a8827",
    event: "REWARDS.DELIVERY.SUCCEEDED",
    payload: { meta: {}, resource: { id: rewardId, type: "rewards" } },
    created_utc: "2026-12-09T14:03:13Z",
  });

  it("the event id is the payload's uuid", () => {
    expect(webhookEventId(realDelivered("R"), "raw")).toBe("3b1a3d29-3156-47b0-bd70-625f580a8827");
    expect(webhookEventId({ id: "a", uuid: "b" }, "raw")).toBe("a");
  });

  it("an ORDERS.CREATED that beats our own save matches by external id, fills in the real ids, and an executed order is approved, not 'pending approval'", async () => {
    const { order } = await setup("creating", { tremendousOrderId: "pending:ext-real", externalId: "ext-real" });
    const result = await handleWebhookEvent(realCreated({ orderId: "ORD_REAL_1", rewardId: "REW_REAL_1", externalId: "ext-real" }), db);
    expect(result).toMatchObject({ status: "applied", outcome: { changed: true, previousStatus: "creating" } });
    expect(await orderRow(order.id)).toMatchObject({
      status: "approved",
      tremendousOrderId: "ORD_REAL_1",
      tremendousRewardId: "REW_REAL_1",
      lastWebhookEvent: "ORDERS.CREATED",
    });
  });

  it("an ORDERS.CREATED for an order that needs approval is pending_approval", async () => {
    const { order } = await setup("creating", { tremendousOrderId: "pending:ext-real-2", externalId: "ext-real-2" });
    await handleWebhookEvent(
      realCreated({ orderId: "ORD_REAL_2", rewardId: "REW_REAL_2", externalId: "ext-real-2", status: "PENDING APPROVAL", approval: { id: "APR_1", status: "pending" } }),
      db,
    );
    expect((await orderRow(order.id)).status).toBe("pending_approval");
  });

  it("an ORDERS.CREATED arriving after the order was saved and approved changes nothing", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_REAL_3", tremendousRewardId: "REW_REAL_3", externalId: "ext-real-3" });
    const result = await handleWebhookEvent(realCreated({ orderId: "ORD_REAL_3", rewardId: "REW_REAL_3", externalId: "ext-real-3" }), db);
    expect(result).toMatchObject({ outcome: { changed: false } });
    expect(await orderRow(order.id)).toMatchObject({ status: "approved", lastWebhookEvent: "ORDERS.CREATED" });
  });

  it("a REWARDS.DELIVERY.SUCCEEDED with an empty meta is matched by the reward resource id", async () => {
    const { station, order } = await setup("approved", { tremendousRewardId: "REW_REAL_4" });
    const result = await handleWebhookEvent(realDelivered("REW_REAL_4"), db);
    expect(result).toMatchObject({ status: "applied", outcome: { changed: true, claim: { userStationId: station.id } } });
    expect((await orderRow(order.id)).status).toBe("delivered");
    expect((await stationRow(station.id)).status).toBe("fulfilled");
  });
});

describe("recordAndProcessWebhook", () => {
  it("stores the event, processes it and marks it processed", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_R1" });
    const eventId = trackEvent();
    const payload = event("REWARDS.DELIVERY.SUCCEEDED", { order: { id: "ORD_R1" } });
    const result = await recordAndProcessWebhook({ eventId, eventType: "REWARDS.DELIVERY.SUCCEEDED", payload }, db);
    expect(result).toMatchObject({ status: "processed", handled: { status: "applied", outcome: { changed: true } } });
    const row = await db.tremendousWebhookEvent.findUniqueOrThrow({ where: { eventId } });
    expect(row.processedAt).toBeInstanceOf(Date);
    expect(row.payload).toMatchObject({ event: "REWARDS.DELIVERY.SUCCEEDED" });
    expect((await orderRow(order.id)).status).toBe("delivered");
  });

  it("a processed event id is a duplicate and runs nothing", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_R2" });
    const eventId = trackEvent();
    const input = { eventId, eventType: "ORDERS.CANCELED", payload: event("ORDERS.CANCELED", { order: { id: "ORD_R2" } }) };
    await recordAndProcessWebhook(input, db);
    const spy = vi.spyOn(db.tremendousOrder, "findFirst");
    const again = await recordAndProcessWebhook(input, db);
    expect(again.status).toBe("duplicate");
    expect(spy).not.toHaveBeenCalled();
    expect((await orderRow(order.id)).status).toBe("canceled");
  });

  it("an event for an order we don't have is still stored as processed", async () => {
    const eventId = trackEvent();
    const result = await recordAndProcessWebhook({ eventId, eventType: "ORDERS.APPROVED", payload: event("ORDERS.APPROVED", { order: { id: "NOPE" } }) }, db);
    expect(result).toMatchObject({ status: "processed", handled: { status: "order_not_found" } });
  });

  function brokenDb() {
    return new Proxy(db, {
      get(target, key) {
        if (key === "tremendousOrder") return { findFirst: async () => { throw new Error("boom"); } };
        return Reflect.get(target, key);
      },
    });
  }

  it("a handler error is stored on the event; when Tremendous retries the event it is processed again", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_R3" });
    const eventId = trackEvent();
    const input = { eventId, eventType: "REWARDS.DELIVERY.SUCCEEDED", payload: event("REWARDS.DELIVERY.SUCCEEDED", { order: { id: "ORD_R3" } }) };

    const failed = await recordAndProcessWebhook(input, brokenDb());
    expect(failed).toMatchObject({ status: "failed", error: "boom" });
    const row = await db.tremendousWebhookEvent.findUniqueOrThrow({ where: { eventId } });
    expect(row).toMatchObject({ processedAt: null, failedError: "boom" });
    expect(row.failedAt).toBeInstanceOf(Date);
    expect((await orderRow(order.id)).status).toBe("approved");

    const retried = await recordAndProcessWebhook(input, db);
    expect(retried.status).toBe("processed");
    expect(await db.tremendousWebhookEvent.count({ where: { eventId } })).toBe(1);
    expect((await orderRow(order.id)).status).toBe("delivered");
    expect(await db.tremendousWebhookEvent.findUniqueOrThrow({ where: { eventId } })).toMatchObject({ failedAt: null, failedError: null });
  });

  it("a storage error is thrown, not swallowed (the route answers 500 so Tremendous retries)", async () => {
    const broken = new Proxy(db, {
      get(target, key) {
        if (key === "tremendousWebhookEvent") return { create: async () => { throw new Error("db down"); } };
        return Reflect.get(target, key);
      },
    });
    await expect(recordAndProcessWebhook({ eventId: trackEvent(), eventType: "X", payload: {} }, broken)).rejects.toThrow("db down");
  });
});

describe("replayWebhookEvent", () => {
  it("re-runs a failed event and clears the failure", async () => {
    const { order } = await setup("approved", { tremendousOrderId: "ORD_P1" });
    const eventId = trackEvent();
    const row = await db.tremendousWebhookEvent.create({
      data: {
        eventId,
        eventType: "REWARDS.DELIVERY.SUCCEEDED",
        payload: event("REWARDS.DELIVERY.SUCCEEDED", { order: { id: "ORD_P1" } }),
        failedAt: new Date(),
        failedError: "boom",
      },
    });
    const result = await replayWebhookEvent(row.id, db);
    expect(result.status).toBe("processed");
    expect(await db.tremendousWebhookEvent.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ failedAt: null, failedError: null });
    expect((await orderRow(order.id)).status).toBe("delivered");
  });

  it("replaying an event that already took effect changes nothing", async () => {
    await setup("delivered", { tremendousOrderId: "ORD_P2" });
    const row = await db.tremendousWebhookEvent.create({
      data: { eventId: trackEvent(), eventType: "REWARDS.DELIVERY.SUCCEEDED", payload: event("REWARDS.DELIVERY.SUCCEEDED", { order: { id: "ORD_P2" } }) },
    });
    const result = await replayWebhookEvent(row.id, db);
    expect(result).toMatchObject({ handled: { outcome: { changed: false } } });
  });

  it("404 for an unknown event", async () => {
    await expect(replayWebhookEvent("00000000-0000-4000-8000-000000000000", db)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("a replay that fails again is a 500 and the failure is stored", async () => {
    const row = await db.tremendousWebhookEvent.create({ data: { eventId: trackEvent(), eventType: "X", payload: {} } });
    const broken = new Proxy(db, {
      get(target, key) {
        if (key === "tremendousOrder") return { findFirst: async () => { throw new Error("boom"); } };
        return Reflect.get(target, key);
      },
    });
    // an empty payload never reaches findFirst, so give it ids
    await db.tremendousWebhookEvent.update({ where: { id: row.id }, data: { payload: event("ORDERS.APPROVED", { order: { id: "X" } }) } });
    await expect(replayWebhookEvent(row.id, broken)).rejects.toMatchObject({ statusCode: 500, message: "Replay failed: boom" });
    expect(await db.tremendousWebhookEvent.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ failedError: "boom" });
  });
});

describe("listWebhookEvents", () => {
  it("filters failed, processed and pending events, newest first", async () => {
    const make = (data: object) => db.tremendousWebhookEvent.create({ data: { eventId: trackEvent(), eventType: "X", payload: {}, ...data } });
    // Distinct, future receive times: the newest rows, in a known order, however many events other tests add.
    const at = (seconds: number) => new Date(Date.now() + seconds * 1000);
    const processed = await make({ processedAt: new Date(), receivedAt: at(60) });
    const failed = await make({ failedAt: new Date(), failedError: "boom", receivedAt: at(61) });
    const pending = await make({ receivedAt: at(62) });
    const ids = async (status?: string) => (await listWebhookEvents(status, db)).map((e) => e.id);

    const all = await ids();
    expect(all.indexOf(pending.id)).toBeLessThan(all.indexOf(failed.id));
    expect(all).toEqual(expect.arrayContaining([failed.id, processed.id, pending.id]));
    expect(await ids("failed")).toContain(failed.id);
    expect(await ids("failed")).not.toContain(processed.id);
    expect(await ids("processed")).toContain(processed.id);
    expect(await ids("processed")).not.toContain(pending.id);
    expect(await ids("pending")).toContain(pending.id);
    expect(await ids("pending")).not.toContain(failed.id);
    expect(await ids("whatever")).toEqual(expect.arrayContaining([failed.id, processed.id, pending.id]));
    expect((await listWebhookEvents(null, db)).length).toBeLessThanOrEqual(100);
  });
});
