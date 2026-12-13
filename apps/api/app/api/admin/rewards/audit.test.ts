import { randomUUID } from "node:crypto";
import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearBalanceCache } from "@laneta/core/tremendous";
import { tremendousAdminAudit, type TremendousAdminAction } from "@/lib/tremendous-admin";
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

// Every Tremendous admin change hands its audit entry (laneta-server's logAdminAction)
// to `tremendousAdminAudit.write`, after the change succeeded. Refused calls hand none.
// The write itself (an AuditLog row) comes with admin (#68).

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
const patchNotes = (await import("./claims/[id]/notes/route")).PATCH;
const markDelivered = (await import("./claims/[id]/mark-delivered/route")).POST;
const resync = (await import("./claims/[id]/resync/route")).POST;
const replay = (await import("./webhook-events/[id]/replay/route")).POST;

const ctx = (id?: string) => ({ params: Promise.resolve<Record<string, string | string[]>>(id ? { id } : {}) });
function call(handler: (req: Request, c: ReturnType<typeof ctx>) => Promise<Response>, id: string | undefined, method: string, body?: unknown) {
  return handler(
    new Request("http://localhost/api/admin/rewards/x", {
      method,
      headers: { authorization: "Bearer valid", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    ctx(id),
  );
}

let admin: Awaited<ReturnType<typeof createTestUser>>;
let entries: (TremendousAdminAction & { adminId: string })[] = [];
const originalWrite = tremendousAdminAudit.write;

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
  entries = [];
  tremendousAdminAudit.write = async (_req, adminId, action) => {
    entries.push({ adminId, ...action });
  };
  admin = await createTestUser({ role: "admin" });
  trackUser(admin.id);
  verifyToken.mockResolvedValue({ sub: admin.clerkId });
});
afterEach(async () => {
  tremendousAdminAudit.write = originalWrite;
  setRateLimiter(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearTremendousEnv();
  await cleanupTremendous();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("Tremendous admin audit entries", () => {
  it("approve-claim: order id, amount and currency, with the admin", async () => {
    const { claim } = await setup(null);
    stubTremendous((path) =>
      path.startsWith("/funding_sources/")
        ? richBalance()
        : jsonResponse(200, { order: { id: "ORD_AUD", status: "PENDING APPROVAL", approval: { id: "APR_1", status: "pending" }, rewards: [{ id: "REW_1", delivery: { status: "SCHEDULED" } }] } }),
    );
    expect((await call(approveClaim, claim.id, "POST")).status).toBe(200);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      adminId: admin.id, action: "rewards.claim.approve_claim", targetId: claim.id, targetType: "UserStation",
      details: { tremendousOrderId: "ORD_AUD", amount: 100, currency: "MXN" }, // amount a number, as laneta-server logged it
    });
  });

  it("approve-send, reject, notes and mark-delivered each hand their entry; refused calls hand none", async () => {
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

    expect(entries.map((e) => e.action)).toEqual([
      "rewards.claim.approve_send", "rewards.claim.reject", "rewards.claim.notes_update", "rewards.claim.manual_delivered",
    ]);
    expect(entries[1]!.details).toMatchObject({ reason: "Duplicate" });
    expect(entries[2]!.details).toEqual({ length: 7 }); // the length, never the text
    expect(entries[3]!.details).toMatchObject({ reason: "Player confirmed" });
    expect(entries.every((e) => e.targetType === "UserStation" && e.adminId === admin.id)).toBe(true);
  });

  it("resync and replay hand their entries", async () => {
    const r = await setup("approved", { tremendousOrderId: "ORD_RS" });
    stubTremendous(() => jsonResponse(200, { order: { id: "ORD_RS", status: "EXECUTED", rewards: [{ id: "REW_1", delivery: { status: "DELIVERED" } }] } }));
    expect((await call(resync, r.claim.id, "POST")).status).toBe(200);

    const event = await testDb.tremendousWebhookEvent.create({
      data: { eventId: `evt_test_${randomUUID()}`, eventType: "REWARDS.DELIVERY.SUCCEEDED", payload: { event: "REWARDS.DELIVERY.SUCCEEDED", payload: { order: { id: "ORD_RS" } } }, failedAt: new Date(), failedError: "boom" },
    });
    expect((await call(replay, event.id, "POST")).status).toBe(200);

    expect(entries.map((x) => x.action)).toEqual(["rewards.claim.resync", "rewards.webhook.replay"]);
    expect(entries[0]!.details).toMatchObject({ tremendousOrderId: "ORD_RS" });
    expect(entries[1]).toMatchObject({ targetId: event.id, targetType: "TremendousWebhookEvent", details: { eventId: event.eventId } });
    await testDb.tremendousWebhookEvent.delete({ where: { id: event.id } });
  });

  it("a failing audit write is logged and doesn't undo a payout that went through", async () => {
    const { claim, order } = await setup("pending_approval", { approvalId: "APR_9" });
    stubTremendous(() => jsonResponse(200, {}));
    tremendousAdminAudit.write = async () => {
      throw new Error("db down");
    };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(approveSend, claim.id, "POST");
    expect(res.status).toBe(200);
    expect(errors).toHaveBeenCalled();
    expect(await testDb.tremendousOrder.findUniqueOrThrow({ where: { id: order!.id } })).toMatchObject({ status: "approved" });
  });
});
