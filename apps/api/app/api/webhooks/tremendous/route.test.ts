import { createHash, createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";
import { claimedStation, cleanupTremendous, clearTremendousEnv, delivered, makeOrder, setTremendousEnv, trackUser } from "@/test/tremendous";

// Real event handling by default; a test can make the next call fail.
const failNext = vi.hoisted(() => ({ mode: null as null | "throw" | "failed" }));
vi.mock("@laneta/core/tremendous", async (importOriginal) => {
  const actual = (await import("@/test/tremendous")).withFakeEmail(await importOriginal<typeof import("@laneta/core/tremendous")>());
  return {
    ...actual,
    recordAndProcessWebhook: (...args: Parameters<typeof actual.recordAndProcessWebhook>) => {
      const mode = failNext.mode;
      failNext.mode = null;
      if (mode === "throw") return Promise.reject(new Error("database unavailable"));
      if (mode === "failed") return Promise.resolve({ status: "failed" as const, event: {} as never, error: "boom" });
      return actual.recordAndProcessWebhook(...args);
    },
  };
});

const { POST } = await import("./route");

const SECRET = "whsec-test";
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

function request(payload: object | string, options: { signature?: string | null; secret?: string } = {}): Request {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.signature !== null) headers["tremendous-webhook-signature"] = options.signature ?? sign(body, options.secret);
  return new Request("http://localhost/api/webhooks/tremendous", { method: "POST", headers, body });
}

async function approvedOrder() {
  const player = await createTestUser();
  const admin = await createTestUser({ role: "admin" });
  trackUser(player.id);
  trackUser(admin.id);
  const station = await claimedStation(player.id);
  const orderId = `ORD_${randomUUID()}`;
  const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id, tremendousOrderId: orderId });
  return { player, station, order, orderId };
}
const deliveredEvent = (orderId: string, id = `evt_test_${randomUUID()}`) => ({ id, event: "REWARDS.DELIVERY.SUCCEEDED", payload: { order: { id: orderId } } });

beforeEach(() => {
  setTremendousEnv();
  delivered.reset();
  failNext.mode = null;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  clearTremendousEnv();
  await cleanupTremendous();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("POST /api/webhooks/tremendous", () => {
  it("500 when no secret is configured", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.TREMENDOUS_WEBHOOK_SECRET;
    const res = await POST(request({ id: "x" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Webhook secret not configured" });
  });

  it("401 for a missing, wrong or tampered signature, and nothing is stored", async () => {
    const before = await testDb.tremendousWebhookEvent.count();
    const payload = deliveredEvent("ORD_X");
    for (const res of [
      await POST(request(payload, { signature: null })),
      await POST(request(payload, { secret: "other" })),
      await POST(request(payload, { signature: "sha256=abc" })),
      await POST(request(JSON.stringify(payload) + " ", { signature: sign(JSON.stringify(payload)) })),
    ]) {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ success: false, error: "invalid signature" });
    }
    expect(await testDb.tremendousWebhookEvent.count()).toBe(before);
  });

  it("400 for a signed body that isn't JSON", async () => {
    const res = await POST(request("not json"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "malformed body" });
  });

  it("delivered: stores the event, fulfils the station and emails the player once", async () => {
    const { player, station, order, orderId } = await approvedOrder();
    const payload = deliveredEvent(orderId);

    const res = await POST(request(payload));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(await testDb.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "delivered", lastWebhookEvent: "REWARDS.DELIVERY.SUCCEEDED" });
    expect((await testDb.userStation.findUniqueOrThrow({ where: { id: station.id } })).status).toBe("fulfilled");
    const stored = await testDb.tremendousWebhookEvent.findUniqueOrThrow({ where: { eventId: payload.id } });
    expect(stored.processedAt).toBeInstanceOf(Date);
    expect(delivered.sent).toEqual([{ to: player.email, subject: "Tu recompensa está en camino", idempotencyKey: `reward_delivered:${order.id}` }]);
  });

  it("accepts the shape Tremendous really sends: a uuid, and the order or reward only under payload.meta / payload.resource", async () => {
    const { player, station, order } = await approvedOrder();
    await testDb.tremendousOrder.update({ where: { id: order.id }, data: { tremendousRewardId: "REW_REAL" } });
    const uuid = `evt_test_${randomUUID()}`;
    const res = await POST(request({ uuid, event: "REWARDS.DELIVERY.SUCCEEDED", payload: { meta: {}, resource: { id: "REW_REAL", type: "rewards" } }, created_utc: "2026-12-09T14:03:13Z" }));
    expect(res.status).toBe(200);
    expect((await testDb.tremendousWebhookEvent.findUniqueOrThrow({ where: { eventId: uuid } })).processedAt).toBeInstanceOf(Date);
    expect((await testDb.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("delivered");
    expect((await testDb.userStation.findUniqueOrThrow({ where: { id: station.id } })).status).toBe("fulfilled");
    expect(delivered.sent.map((e) => e.to)).toEqual([player.email]);
  });

  it("the same event again is a duplicate: 200, nothing changes, no second email", async () => {
    const { orderId } = await approvedOrder();
    const payload = deliveredEvent(orderId);
    await POST(request(payload));
    const again = await POST(request(payload));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ received: true, skipped: "duplicate" });
    expect(delivered.sent).toHaveLength(1);
  });

  it("a different event for an order that already moved on changes nothing and sends nothing", async () => {
    const { orderId, order } = await approvedOrder();
    await POST(request(deliveredEvent(orderId)));
    delivered.reset();
    const res = await POST(request(deliveredEvent(orderId)));
    expect(res.status).toBe(200);
    expect(delivered.sent).toEqual([]);
    expect((await testDb.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("delivered");
  });

  it("an event for an unknown order, or one we don't track, is accepted", async () => {
    expect((await POST(request({ id: `evt_test_${randomUUID()}`, event: "ORDERS.APPROVED", payload: { order: { id: "NOPE" } } }))).status).toBe(200);
    expect((await POST(request({ id: `evt_test_${randomUUID()}`, event: "TOPUPS.CREATED", payload: {} }))).status).toBe(200);
  });

  it("an event without an id is recognised by its body", async () => {
    const { orderId } = await approvedOrder();
    const payload = { event: "REWARDS.DELIVERY.SUCCEEDED", payload: { order: { id: orderId } } };
    await POST(request(payload));
    const again = await POST(request(payload));
    expect(await again.json()).toEqual({ received: true, skipped: "duplicate" });
    await testDb.tremendousWebhookEvent.delete({ where: { eventId: createHash("sha256").update(JSON.stringify(payload)).digest("hex") } });
  });

  it("an event whose handling failed answers 500 so Tremendous retries", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    failNext.mode = "failed";
    const res = await POST(request(deliveredEvent("ORD_ANY")));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Webhook handling failed" });
  });

  it("a storage error answers 500 so Tremendous retries (laneta-server answered 200 first and lost the event)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { orderId, order } = await approvedOrder();
    const payload = deliveredEvent(orderId);

    failNext.mode = "throw";
    const res = await POST(request(payload));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Webhook handling failed" });
    expect((await testDb.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("approved");

    const retry = await POST(request(payload));
    expect(retry.status).toBe(200);
    expect((await testDb.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("delivered");
  });
});
