import { randomUUID } from "node:crypto";
import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearBalanceCache } from "@laneta/core/tremendous";
import { setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";
import {
  claimedStation,
  cleanupTremendous,
  clearTremendousEnv,
  delivered,
  jsonResponse,
  makeOrder,
  richBalance,
  setTremendousEnv,
  stubTremendous,
  trackUser,
} from "@/test/tremendous";

const realtime = vi.hoisted(() => ({ emitToAdmins: vi.fn() }));
vi.mock("@laneta/core/realtime", async (importOriginal) => ({ ...(await importOriginal<object>()), emitToAdmins: realtime.emitToAdmins }));
vi.mock("@laneta/core/tremendous", async (importOriginal) =>
  (await import("@/test/tremendous")).withFakeEmail(await importOriginal<typeof import("@laneta/core/tremendous")>()));

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const approveClaim = (await import("./claims/[id]/approve-claim/route")).POST;
const approveSend = (await import("./claims/[id]/approve-send/route")).POST;
const reject = (await import("./claims/[id]/reject/route")).POST;
const getOrder = (await import("./claims/[id]/order/route")).GET;
const patchNotes = (await import("./claims/[id]/notes/route")).PATCH;
const markDelivered = (await import("./claims/[id]/mark-delivered/route")).POST;
const resync = (await import("./claims/[id]/resync/route")).POST;
const stuckOrders = (await import("./stuck-orders/route")).GET;
const listEvents = (await import("./webhook-events/route")).GET;
const replay = (await import("./webhook-events/[id]/replay/route")).POST;
const balance = (await import("./tremendous/balance/route")).GET;

const routeContext = (id?: string): { params: Promise<Record<string, string | string[]>> } => ({ params: Promise.resolve<Record<string, string | string[]>>(id ? { id } : {}) });
function call(handler: (req: Request, ctx: ReturnType<typeof routeContext>) => Promise<Response>, id: string | undefined, init: { method?: string; body?: unknown; token?: boolean; query?: string } = {}) {
  const headers: Record<string, string> = {};
  if (init.token !== false) headers.authorization = "Bearer valid";
  const body = init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body);
  return handler(new Request(`http://localhost/api/admin/rewards/x${init.query ?? ""}`, { method: init.method ?? "POST", headers, body }), routeContext(id));
}

let admin: Awaited<ReturnType<typeof createTestUser>>;
async function signInAsAdmin(role: "admin" | "superadmin" = "admin") {
  admin = await createTestUser({ role });
  trackUser(admin.id);
  verifyToken.mockResolvedValue({ sub: admin.clerkId });
}
async function setup(status: Parameters<typeof makeOrder>[0]["status"] | null, extra: { approvalId?: string | null; tremendousOrderId?: string } = {}) {
  const player = await createTestUser();
  trackUser(player.id);
  const station = await claimedStation(player.id);
  const order = status ? await makeOrder({ userId: player.id, adminId: admin.id, status, userStationId: station.id, ...extra }) : null;
  return { player, station, order };
}
const orderRow = (id: string) => testDb.tremendousOrder.findUniqueOrThrow({ where: { id } });
const stationRow = (id: string) => testDb.userStation.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  setTremendousEnv();
  process.env.TREMENDOUS_ENABLED = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
  delivered.reset();
  clearBalanceCache();
  setRateLimiter(new MemoryRateLimiter());
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  await signInAsAdmin();
});
afterEach(async () => {
  realtime.emitToAdmins.mockClear();
  setRateLimiter(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearTremendousEnv();
  await cleanupTremendous();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

const everyRoute = [
  ["approve-claim", approveClaim], ["approve-send", approveSend], ["reject", reject], ["order", getOrder], ["notes", patchNotes],
  ["mark-delivered", markDelivered], ["resync", resync],
] as const;

describe("access", () => {
  it.each(everyRoute)("%s: 401 without a token", async (_name, handler) => {
    expect((await call(handler, "x", { token: false })).status).toBe(401);
  });

  it.each(everyRoute)("%s: 403 for a player", async (_name, handler) => {
    const player = await createTestUser({ role: "user" });
    trackUser(player.id);
    verifyToken.mockResolvedValue({ sub: player.clerkId });
    const res = await call(handler, "x", { body: {} });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "Forbidden - insufficient role" });
  });

  it.each([["stuck-orders", stuckOrders], ["webhook-events", listEvents], ["replay", replay], ["balance", balance]] as const)("%s: 401 and 403", async (_name, handler) => {
    expect((await call(handler, "x", { token: false })).status).toBe(401);
    const player = await createTestUser({ role: "user" });
    trackUser(player.id);
    verifyToken.mockResolvedValue({ sub: player.clerkId });
    expect((await call(handler, "x")).status).toBe(403);
  });

  it("a superadmin is allowed", async () => {
    await signInAsAdmin("superadmin");
    stubTremendous(() => richBalance());
    expect((await call(balance, undefined, { method: "GET" })).status).toBe(200);
  });

  it("admin actions are limited to 10 a minute per admin", async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await call(patchNotes, "none", { method: "PATCH", body: { notes: "x" } })).status;
    expect(last).toBe(429);
    await signInAsAdmin();
    expect((await call(patchNotes, "none", { method: "PATCH", body: { notes: "x" } })).status).toBe(404);
  });
});

describe("TREMENDOUS_ENABLED", () => {
  it.each([["approve-claim", approveClaim], ["approve-send", approveSend], ["reject", reject], ["resync", resync], ["replay", replay]] as const)(
    "%s answers 503 tremendous_disabled unless the value is exactly true",
    async (_name, handler) => {
      for (const value of [undefined, "false", "TRUE", "1", "yes"]) {
        if (value === undefined) delete process.env.TREMENDOUS_ENABLED;
        else process.env.TREMENDOUS_ENABLED = value;
        const res = await call(handler, "x", { body: {} });
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ success: false, error: "Tremendous integration is currently disabled", code: "tremendous_disabled" });
      }
    },
  );

  it("mark-delivered, notes and the reads keep working while it is off, so in-flight orders can be closed", async () => {
    delete process.env.TREMENDOUS_ENABLED;
    stubTremendous(() => richBalance());
    const { station, order } = await setup("approved");
    expect((await call(getOrder, station.id, { method: "GET" })).status).toBe(200);
    expect((await call(patchNotes, station.id, { method: "PATCH", body: { notes: "n" } })).status).toBe(200);
    expect((await call(markDelivered, station.id, { body: { reason: "confirmed with the player" } })).status).toBe(200);
    expect((await orderRow(order!.id)).status).toBe("delivered");
    expect((await call(stuckOrders, undefined, { method: "GET" })).status).toBe(200);
    expect((await call(listEvents, undefined, { method: "GET" })).status).toBe(200);
    expect((await call(balance, undefined, { method: "GET" })).status).toBe(200);
  });
});

describe("approve-claim", () => {
  it("creates the order at Tremendous and answers it with the redeem and dashboard fields", async () => {
    const { player, station } = await setup(null);
    const calls = stubTremendous((path) => {
      if (path.startsWith("/funding_sources/")) return richBalance();
      return jsonResponse(200, { order: { id: "ORD_NEW", status: "PENDING APPROVAL", approval: { id: "APR_1", status: "pending" }, rewards: [{ id: "REW_1", delivery: { status: "SCHEDULED" } }] } });
    });

    const res = await call(approveClaim, station.id);

    expect(res.status).toBe(200);
    const { success, data } = await res.json();
    expect(success).toBe(true);
    expect(data).toMatchObject({
      status: "pending_approval", tremendousOrderId: "ORD_NEW", amount: 100, currency: "MXN", recipientEmail: player.email, createdByAdminId: admin.id,
      redeemUrl: null, dashboardUrl: "https://app.tremendous.com/orders/ORD_NEW", isStale: false,
    });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/orders");
    expect(post.body).toMatchObject({ external_id: data.externalId, reward: { value: { denomination: 100, currency_code: "MXN" } } });
  });

  it("the same call again returns the order and doesn't call Tremendous", async () => {
    const { station } = await setup("pending_approval");
    const calls = stubTremendous(() => richBalance());
    const res = await call(approveClaim, station.id);
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it("404 unknown claim, 400 when it isn't claimed", async () => {
    stubTremendous(() => richBalance());
    expect((await call(approveClaim, randomUUID())).status).toBe(404);
    const { station } = await setup(null);
    await testDb.userStation.update({ where: { id: station.id }, data: { status: "available" } });
    const res = await call(approveClaim, station.id);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Cannot approve-claim station with status: available");
  });

  it("402 when the balance can't cover it; nothing is stored", async () => {
    const { station } = await setup(null);
    stubTremendous(() => jsonResponse(200, { funding_source: { meta: { available_cents: 100, currency_code: "MXN" } } }));
    const res = await call(approveClaim, station.id);
    expect(res.status).toBe(402);
    expect(await testDb.tremendousOrder.count({ where: { userStationId: station.id } })).toBe(0);
  });

  it("a refusal from Tremendous is a 502 with its answer as details, and the order stays `creating`", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { station } = await setup(null);
    stubTremendous((path) => (path.startsWith("/funding_sources/") ? richBalance() : jsonResponse(400, { errors: { message: "bad campaign" } })));
    const res = await call(approveClaim, station.id);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ success: false, error: "Tremendous create order failed (400): bad campaign", details: { errors: { message: "bad campaign" } } });
    expect((await testDb.tremendousOrder.findUniqueOrThrow({ where: { userStationId: station.id } })).status).toBe("creating");
  });

  it("500 naming the missing setting", async () => {
    const { station } = await setup(null);
    delete process.env.TREMENDOUS_CAMPAIGN_ID;
    const res = await call(approveClaim, station.id);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("TREMENDOUS_CAMPAIGN_ID");
  });
});

describe("approve-send", () => {
  it("approves at Tremendous and records who", async () => {
    const { station, order } = await setup("pending_approval", { approvalId: "APR_7" });
    const calls = stubTremendous(() => jsonResponse(200, {}));
    const res = await call(approveSend, station.id);
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ method: "POST", path: "/order_approvals/APR_7/approve", body: {} }]);
    expect(await orderRow(order!.id)).toMatchObject({ status: "approved", approvedByAdminId: admin.id });
    expect((await res.json()).data.status).toBe("approved");
  });

  it("404 without an order, 400 unless pending, 502 when Tremendous refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubTremendous(() => jsonResponse(400, { errors: { message: "nope" } }));
    const none = await setup(null);
    expect((await call(approveSend, none.station.id)).status).toBe(404);
    const wrong = await setup("approved");
    const res = await call(approveSend, wrong.station.id);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Cannot approve-send order with status: approved");
    const pending = await setup("pending_approval", { approvalId: "APR_8" });
    expect((await call(approveSend, pending.station.id)).status).toBe(502);
  });
});

describe("reject", () => {
  it("rejects the approval, cancels the order and frees the station with the reason", async () => {
    const { station, order } = await setup("pending_approval", { approvalId: "APR_9" });
    const calls = stubTremendous(() => jsonResponse(200, {}));
    const res = await call(reject, station.id, { body: { reason: "Duplicate account" } });
    expect(res.status).toBe(200);
    expect(calls[0]).toMatchObject({ path: "/order_approvals/APR_9/reject" });
    const { data } = await res.json();
    expect(data.userStation).toMatchObject({ id: station.id, status: "available", rejectionReason: "Duplicate account" });
    expect(data.tremendousOrderId).toBe(order!.tremendousOrderId);
    expect(await orderRow(order!.id)).toMatchObject({ status: "canceled", userStationId: null });
  });

  it("works without a body ('Admin rejection') and without an order", async () => {
    const { station } = await setup(null);
    const res = await call(reject, station.id);
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ tremendousOrderId: null, userStation: { status: "available", rejectionReason: "Admin rejection" } });
  });

  it("400 for broken JSON, an approved order or a fulfilled station; 404 unknown", async () => {
    const { station } = await setup("approved");
    expect((await call(reject, station.id, { body: "{nope" })).status).toBe(400);
    expect((await call(reject, station.id, { body: { reason: "x" } })).status).toBe(400);
    expect((await call(reject, randomUUID(), { body: {} })).status).toBe(404);
    const other = await setup(null);
    await testDb.userStation.update({ where: { id: other.station.id }, data: { status: "fulfilled" } });
    const res = await call(reject, other.station.id, { body: {} });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Cannot reject a claim with status: fulfilled");
  });
});

describe("order, notes and mark-delivered", () => {
  it("order: the decorated order, or null", async () => {
    const none = await setup(null);
    expect((await (await call(getOrder, none.station.id, { method: "GET" })).json())).toEqual({ success: true, data: null });
    const { station } = await setup("approved");
    const { data } = await (await call(getOrder, station.id, { method: "GET" })).json();
    expect(data).toMatchObject({ status: "approved", redeemUrl: null, isStale: false });
  });

  it("notes: saves, clears with null, 404 without an order, 400 for broken JSON", async () => {
    const { station } = await setup("approved");
    expect((await (await call(patchNotes, station.id, { method: "PATCH", body: { notes: "called the player" } })).json()).data.adminNotes).toBe("called the player");
    expect((await (await call(patchNotes, station.id, { method: "PATCH", body: { notes: null } })).json()).data.adminNotes).toBeNull();
    expect((await call(patchNotes, station.id, { method: "PATCH", body: "{" })).status).toBe(400);
    const none = await setup(null);
    expect((await call(patchNotes, none.station.id, { method: "PATCH", body: { notes: "x" } })).status).toBe(404);
  });

  it("mark-delivered: needs a reason; closes the order and the station together; no email", async () => {
    const { station, order } = await setup("delivery_failed");
    expect((await call(markDelivered, station.id, { body: {} })).status).toBe(400);
    const res = await call(markDelivered, station.id, { body: { reason: "Player confirmed receipt" } });
    expect(res.status).toBe(200);
    expect(await orderRow(order!.id)).toMatchObject({ status: "delivered", manuallyMarkedBy: admin.id, manualOverrideReason: "Player confirmed receipt" });
    expect((await stationRow(station.id)).status).toBe("fulfilled");
    expect(delivered.sent).toEqual([]);
  });

  it("mark-delivered: 400 for an order that isn't approved, failed or flagged; 404 without an order", async () => {
    const pending = await setup("pending_approval");
    const res = await call(markDelivered, pending.station.id, { body: { reason: "x" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Cannot mark delivered: order is pending_approval");
    const none = await setup(null);
    expect((await call(markDelivered, none.station.id, { body: { reason: "x" } })).status).toBe(404);
  });
});

describe("resync", () => {
  it("applies Tremendous's answer like a webhook: delivered fulfils the station and emails the player", async () => {
    const { player, station, order } = await setup("approved", { tremendousOrderId: "ORD_RS" });
    stubTremendous(() => jsonResponse(200, { order: { id: "ORD_RS", status: "EXECUTED", rewards: [{ id: "R", delivery: { status: "SUCCEEDED" } }] } }));
    const res = await call(resync, station.id);
    expect(res.status).toBe(200);
    expect((await res.json()).data.status).toBe("delivered");
    expect((await orderRow(order!.id)).status).toBe("delivered");
    expect((await stationRow(station.id)).status).toBe("fulfilled");
    expect(delivered.sent.map((e) => e.to)).toEqual([player.email]);

    await call(resync, station.id);
    expect(delivered.sent).toHaveLength(1);
  });

  it("404 without an order; 502 when Tremendous fails; a `creating` order is returned as it is", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const none = await setup(null);
    expect((await call(resync, none.station.id)).status).toBe(404);
    const failing = await setup("approved", { tremendousOrderId: "ORD_F" });
    stubTremendous(() => jsonResponse(404, { errors: { message: "gone" } }));
    expect((await call(resync, failing.station.id)).status).toBe(502);
    const creating = await setup("creating", { tremendousOrderId: "pending:abc" });
    const res = await call(resync, creating.station.id);
    expect(res.status).toBe(200);
    expect((await res.json()).data.status).toBe("creating");
  });
});

describe("stuck orders, webhook events, replay and balance", () => {
  it("stuck-orders lists an approved order with no webhook for an hour", async () => {
    const player = await createTestUser();
    trackUser(player.id);
    const stuck = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", approvedAt: new Date(Date.now() - 3_600_000) });
    const fresh = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", approvedAt: new Date() });
    const { data } = await (await call(stuckOrders, undefined, { method: "GET" })).json();
    const ids = data.map((o: { id: string }) => o.id);
    expect(ids).toContain(stuck.id);
    expect(ids).not.toContain(fresh.id);
  });

  it("webhook-events filters by status", async () => {
    const make = (data: object) => testDb.tremendousWebhookEvent.create({ data: { eventId: `evt_test_${randomUUID()}`, eventType: "X", payload: {}, ...data } });
    const failed = await make({ failedAt: new Date(), failedError: "boom" });
    const processed = await make({ processedAt: new Date() });
    const ids = async (query: string) => (await (await call(listEvents, undefined, { method: "GET", query })).json()).data.map((e: { id: string }) => e.id);
    expect(await ids("?status=failed")).toContain(failed.id);
    expect(await ids("?status=failed")).not.toContain(processed.id);
    expect(await ids("?status=processed")).toContain(processed.id);
    expect(await ids("")).toEqual(expect.arrayContaining([failed.id, processed.id]));
  });

  it("replay runs a failed event again, once", async () => {
    const { player, order } = await setup("approved", { tremendousOrderId: "ORD_RP" });
    const event = await testDb.tremendousWebhookEvent.create({
      data: { eventId: `evt_test_${randomUUID()}`, eventType: "REWARDS.DELIVERY.SUCCEEDED", payload: { event: "REWARDS.DELIVERY.SUCCEEDED", payload: { order: { id: "ORD_RP" } } }, failedAt: new Date(), failedError: "boom" },
    });
    const res = await call(replay, event.id);
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ id: event.id, failedAt: null, failedError: null });
    expect((await orderRow(order!.id)).status).toBe("delivered");
    expect(delivered.sent.map((e) => e.to)).toEqual([player.email]);

    await call(replay, event.id);
    expect(delivered.sent).toHaveLength(1);
  });

  it("replay: 404 for an unknown event", async () => {
    expect((await call(replay, randomUUID())).status).toBe(404);
  });

  it("balance answers the funding source's balance; 502 when Tremendous fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubTremendous(() => richBalance());
    expect(await (await call(balance, undefined, { method: "GET" })).json()).toEqual({
      success: true,
      data: { availableCents: 5_000_000, currency: "MXN", lowBalance: false, method: "balance" },
    });
    clearBalanceCache();
    // No currency from Tremendous: "USD", as laneta-server answered (the admin app formats with it).
    stubTremendous(() => jsonResponse(200, { funding_source: { method: "balance", meta: { available_cents: 1200 } } }));
    expect((await (await call(balance, undefined, { method: "GET" })).json()).data).toMatchObject({ availableCents: 1200, currency: "USD" });
    clearBalanceCache();
    stubTremendous(() => jsonResponse(401, { errors: { message: "bad key" } }));
    const res = await call(balance, undefined, { method: "GET" });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Tremendous balance lookup failed (401): bad key");
  });
});

describe("tremendous:order:updated (admin room)", () => {
  const sent = () => realtime.emitToAdmins.mock.calls.filter(([event]) => event === "tremendous:order:updated").map(([, data]) => data);

  it("approve-claim: the new order", async () => {
    const { station } = await setup(null);
    stubTremendous((path) =>
      path.startsWith("/funding_sources/")
        ? richBalance()
        : jsonResponse(200, { order: { id: "ORD_EVT", status: "PENDING APPROVAL", approval: { id: "APR_E", status: "pending" }, rewards: [{ id: "REW_E" }] } }),
    );
    expect((await call(approveClaim, station.id)).status).toBe(200);
    expect(sent()).toEqual([{ userStationId: station.id, tremendousOrderId: "ORD_EVT", status: "pending_approval" }]);
  });

  it("approve-claim again for an existing order: nothing changed, nothing sent", async () => {
    const { station } = await setup("pending_approval");
    stubTremendous(() => jsonResponse(500, {}));
    expect((await call(approveClaim, station.id)).status).toBe(200);
    expect(sent()).toEqual([]);
  });

  it("approve-send", async () => {
    const { station, order } = await setup("pending_approval", { approvalId: "APR_E2" });
    stubTremendous(() => jsonResponse(200, {}));
    expect((await call(approveSend, station.id)).status).toBe(200);
    expect(sent()).toEqual([{ userStationId: station.id, tremendousOrderId: order!.tremendousOrderId, status: "approved" }]);
  });

  it("reject: laneta-server's payload with status rejected", async () => {
    const { station, order } = await setup("pending_approval", { approvalId: "APR_E3" });
    stubTremendous(() => jsonResponse(200, {}));
    expect((await call(reject, station.id, { body: { reason: "dup" } })).status).toBe(200);
    expect(sent()).toEqual([{ userStationId: station.id, tremendousOrderId: order!.tremendousOrderId, status: "rejected" }]);
  });

  it("mark-delivered", async () => {
    const { station, order } = await setup("delivery_failed");
    expect((await call(markDelivered, station.id, { body: { reason: "confirmed" } })).status).toBe(200);
    expect(sent()).toEqual([{ userStationId: station.id, tremendousOrderId: order!.tremendousOrderId, status: "delivered" }]);
  });

  it("nothing when the action is refused", async () => {
    const { station } = await setup("approved");
    expect((await call(approveSend, station.id)).status).toBe(400);
    expect(sent()).toEqual([]);
  });
});
