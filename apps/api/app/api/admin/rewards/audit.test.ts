import { randomUUID } from "node:crypto";
import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearBalanceCache } from "@laneta/core/tremendous";
import { adminRateLimitKey } from "@/lib/admin";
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

// Every admin rewards change writes its AuditLog row (admin id, IP, action, target),
// in the change's own transaction for the database-only routes. Refused calls write nothing.

vi.mock("@laneta/core/tremendous", async (importOriginal) =>
  (await import("@/test/tremendous")).withFakeEmail(await importOriginal<typeof import("@laneta/core/tremendous")>()));

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const task = await import("./tasks/[id]/route");
const stations = await import("./stations/route");
const station = await import("./stations/[id]/route");
const bonus = await import("./bonus/route");
const approveClaim = (await import("./claims/[id]/approve-claim/route")).POST;
const approveSend = (await import("./claims/[id]/approve-send/route")).POST;
const reject = (await import("./claims/[id]/reject/route")).POST;
const patchNotes = (await import("./claims/[id]/notes/route")).PATCH;
const markDelivered = (await import("./claims/[id]/mark-delivered/route")).POST;
const resync = (await import("./claims/[id]/resync/route")).POST;
const replay = (await import("./webhook-events/[id]/replay/route")).POST;

const IP = "203.0.113.9";
const ctx = (id?: string) => ({ params: Promise.resolve<Record<string, string | string[]>>(id ? { id } : {}) });
function call(handler: (req: Request, c: ReturnType<typeof ctx>) => Promise<Response>, id: string | undefined, method: string, body?: unknown) {
  return handler(
    new Request("http://localhost/api/admin/rewards/x", {
      method,
      headers: { authorization: "Bearer valid", "content-type": "application/json", "x-real-ip": IP },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    ctx(id),
  );
}

let admin: Awaited<ReturnType<typeof createTestUser>>;
const createdStations: string[] = [];
const auditRows = () => testDb.auditLog.findMany({ where: { adminId: admin.id }, orderBy: { createdAt: "asc" } });

async function setup(status: Parameters<typeof makeOrder>[0]["status"] | null, extra: { approvalId?: string | null; tremendousOrderId?: string } = {}) {
  const player = await createTestUser();
  trackUser(player.id);
  const claim = await claimedStation(player.id);
  const order = status ? await makeOrder({ userId: player.id, adminId: admin.id, status, userStationId: claim.id, ...extra }) : null;
  return { player, claim, order };
}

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
  admin = await createTestUser({ role: "admin" });
  trackUser(admin.id);
  verifyToken.mockResolvedValue({ sub: admin.clerkId });
});
afterEach(async () => {
  await testDb.auditLog.deleteMany({ where: { adminId: admin.id } });
  setRateLimiter(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearTremendousEnv();
  await cleanupTremendous();
  await testDb.userStation.deleteMany({ where: { stationId: { in: createdStations } } });
  await testDb.rewardStation.deleteMany({ where: { id: { in: createdStations.splice(0) } } });
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("rewards (database) routes", () => {
  it("station create, update and delete each write a row with the admin and IP", async () => {
    const created = await (await call(stations.POST, undefined, "POST", { name: `Audit ${randomUUID()}`, pointsRequired: 50 })).json();
    const id: string = created.data.id;
    createdStations.push(id);
    expect((await call(station.PATCH, id, "PATCH", { pointsRequired: 75 })).status).toBe(200);
    expect((await call(station.DELETE, id, "DELETE")).status).toBe(200);

    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual(["rewards.station.create", "rewards.station.update", "rewards.station.delete"]);
    expect(rows.every((r) => r.targetId === id && r.targetType === "RewardStation" && r.ipAddress === IP && r.adminId === admin.id)).toBe(true);
  });

  it("task update writes its row with the changes", async () => {
    const row = await testDb.rewardTask.findFirstOrThrow();
    const res = await call(task.PATCH, row.id, "PATCH", { isActive: row.isActive });
    expect(res.status).toBe(200);
    const [entry] = await auditRows();
    expect(entry).toMatchObject({ action: "rewards.task.update", targetId: row.id, targetType: "RewardTask" });
  });

  it("bonus writes `rewards.bonus` with the user and points; a refused bonus writes nothing", async () => {
    const player = await createTestUser();
    trackUser(player.id);
    const ok = await call(bonus.POST, undefined, "POST", { userId: player.id, points: 5, description: "Audit test" });
    expect(ok.status).toBe(200);
    expect((await call(bonus.POST, undefined, "POST", { userId: randomUUID(), points: 5 })).status).toBe(404);
    expect((await call(bonus.POST, undefined, "POST", { userId: player.id, points: -1 })).status).toBe(400);

    const rows = await auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "rewards.bonus", targetId: player.id, targetType: "User", details: { points: 5, description: "Audit test" } });
  });
});

describe("Tremendous routes", () => {
  it("approve-claim: order id, amount and currency", async () => {
    const { claim } = await setup(null);
    stubTremendous((path) =>
      path.startsWith("/funding_sources/")
        ? richBalance()
        : jsonResponse(200, { order: { id: "ORD_AUD", status: "PENDING APPROVAL", approval: { id: "APR_1", status: "pending" }, rewards: [{ id: "REW_1", delivery: { status: "SCHEDULED" } }] } }),
    );
    expect((await call(approveClaim, claim.id, "POST")).status).toBe(200);
    const [entry] = await auditRows();
    expect(entry).toMatchObject({
      action: "rewards.claim.approve_claim", targetId: claim.id, targetType: "UserStation", ipAddress: IP,
      details: { tremendousOrderId: "ORD_AUD", currency: "MXN" },
    });
  });

  it("approve-send, reject, notes and mark-delivered each write their row; refused calls write none", async () => {
    const a = await setup("pending_approval", { approvalId: "APR_7" });
    stubTremendous(() => jsonResponse(200, {}));
    expect((await call(approveSend, a.claim.id, "POST")).status).toBe(200);
    expect((await call(approveSend, a.claim.id, "POST")).status).toBe(400); // no longer pending

    const b = await setup("pending_approval", { approvalId: "APR_8" });
    expect((await call(reject, b.claim.id, "POST", { reason: "Duplicate" })).status).toBe(200);

    const c = await setup("delivery_failed");
    expect((await call(patchNotes, c.claim.id, "PATCH", { notes: "checked" })).status).toBe(200);
    expect((await call(markDelivered, c.claim.id, "POST", {})).status).toBe(400); // reason required
    expect((await call(markDelivered, c.claim.id, "POST", { reason: "Player confirmed" })).status).toBe(200);

    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual([
      "rewards.claim.approve_send", "rewards.claim.reject", "rewards.claim.notes_update", "rewards.claim.manual_delivered",
    ]);
    expect(rows[1]!.details).toMatchObject({ reason: "Duplicate" });
    expect(rows[2]!.details).toEqual({ length: 7 }); // the length, never the text
    expect(rows[3]!.details).toMatchObject({ reason: "Player confirmed" });
    expect(rows.every((r) => r.targetType === "UserStation")).toBe(true);
  });

  it("resync and replay write their rows", async () => {
    const r = await setup("approved", { tremendousOrderId: "ORD_RS" });
    stubTremendous(() => jsonResponse(200, { order: { id: "ORD_RS", status: "EXECUTED", rewards: [{ id: "REW_1", delivery: { status: "DELIVERED" } }] } }));
    expect((await call(resync, r.claim.id, "POST")).status).toBe(200);

    const event = await testDb.tremendousWebhookEvent.create({
      data: { eventId: `evt_test_${randomUUID()}`, eventType: "REWARDS.DELIVERY.SUCCEEDED", payload: { event: "REWARDS.DELIVERY.SUCCEEDED", payload: { order: { id: "ORD_RS" } } }, failedAt: new Date(), failedError: "boom" },
    });
    expect((await call(replay, event.id, "POST")).status).toBe(200);

    const rows = await auditRows();
    expect(rows.map((x) => x.action)).toEqual(["rewards.claim.resync", "rewards.webhook.replay"]);
    expect(rows[0]!.details).toMatchObject({ tremendousOrderId: "ORD_RS" });
    expect(rows[1]).toMatchObject({ targetId: event.id, targetType: "TremendousWebhookEvent", details: { eventId: event.eventId } });
    await testDb.tremendousWebhookEvent.delete({ where: { id: event.id } });
  });

  it("a failing audit write is logged and doesn't undo a payout that went through", async () => {
    const { claim, order } = await setup("pending_approval", { approvalId: "APR_9" });
    stubTremendous(() => jsonResponse(200, {}));
    const failing = vi.spyOn((await import("@laneta/db")).prisma.auditLog, "create").mockRejectedValue(new Error("db down"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(approveSend, claim.id, "POST");
    failing.mockRestore();
    expect(res.status).toBe(200);
    expect(errors).toHaveBeenCalled();
    expect(await testDb.tremendousOrder.findUniqueOrThrow({ where: { id: order!.id } })).toMatchObject({ status: "approved" });
  });

  it("admin actions share the `admin:<id>` limit bucket", async () => {
    expect(adminRateLimitKey(admin.id)).toBe(`admin:${admin.id}`);
    const { claim } = await setup("delivery_failed");
    for (let i = 0; i < 10; i++) expect((await call(patchNotes, claim.id, "PATCH", { notes: String(i) })).status).toBe(200);
    expect((await call(patchNotes, claim.id, "PATCH", { notes: "11th" })).status).toBe(429);
  });
});
