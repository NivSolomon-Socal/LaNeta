import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TremendousApiError } from "./client";
import { claimedStation, cleanup, clearEnv, db, fakeClient, makeOrder, newTrackedUser, remoteOrder, setEnv } from "./test-utils";
import { clearBalanceCache } from "./orders";
import { runStuckOrderSweep } from "./sweep";

beforeEach(() => {
  setEnv();
  process.env.TREMENDOUS_ENABLED = "true";
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  clearBalanceCache();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  clearEnv();
  delete process.env.UNSUBSCRIBE_SECRET;
  await cleanup();
});
afterAll(() => db.$disconnect());

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
const emailDeps = (sent: string[]) => ({
  db,
  sender: { send: async (e: { to: string | string[] }) => (sent.push(String(e.to)), { ok: true as const, id: "re_1" }) },
  retry: { backoffMs: [0], attemptTimeoutMs: 200 },
});

async function stuckApproved(tremendousOrderId: string) {
  const [player, admin] = await Promise.all([newTrackedUser(), newTrackedUser()]);
  const station = await claimedStation(player.id);
  const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id, tremendousOrderId, approvedAt: hoursAgo(2), createdAt: hoursAgo(3) });
  return { player, admin, station, order };
}

describe("runStuckOrderSweep", () => {
  it("does nothing when TREMENDOUS_ENABLED isn't exactly true", async () => {
    const client = fakeClient();
    for (const value of [undefined, "false", "TRUE", "1"]) {
      if (value === undefined) delete process.env.TREMENDOUS_ENABLED;
      else process.env.TREMENDOUS_ENABLED = value;
      expect(await runStuckOrderSweep({ client })).toBeNull();
    }
    expect(client.get).not.toHaveBeenCalled();
  });

  it("re-syncs a stuck order like a webhook: delivered, station fulfilled, email sent", async () => {
    const { station, order, player } = await stuckApproved("ORD_SWEEP_1");
    const client = fakeClient();
    client.get.mockImplementation(async (path: string) => {
      if (path === "/orders/ORD_SWEEP_1") return { order: remoteOrder({ id: "ORD_SWEEP_1", approval: null, status: "EXECUTED", rewards: [{ delivery: { status: "SUCCEEDED" } }] }) };
      throw new TremendousApiError(404, "not mine", null);
    });
    const sent: string[] = [];

    const result = await runStuckOrderSweep({ client, email: emailDeps(sent) });

    expect(result!.corrected).toBeGreaterThanOrEqual(1);
    expect((await db.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("delivered");
    expect((await db.userStation.findUniqueOrThrow({ where: { id: station.id } })).status).toBe("fulfilled");
    expect(sent).toEqual([player.email]);

    // The next sweep no longer finds it, and sends nothing more.
    sent.length = 0;
    await runStuckOrderSweep({ client, email: emailDeps(sent) });
    expect(sent).toEqual([]);
  });

  it("an order whose state didn't change isn't counted, and one that fails doesn't stop the rest", async () => {
    const a = await stuckApproved("ORD_SWEEP_A");
    const b = await stuckApproved("ORD_SWEEP_B");
    const client = fakeClient();
    client.get.mockImplementation(async (path: string) => {
      if (path === "/orders/ORD_SWEEP_A") throw new TremendousApiError(500, "down", null);
      if (path === "/orders/ORD_SWEEP_B") return { order: remoteOrder({ id: "ORD_SWEEP_B", approval: null, status: "EXECUTED", rewards: [{ delivery: { status: "SUCCEEDED" } }] }) };
      throw new TremendousApiError(404, "not mine", null);
    });
    const result = await runStuckOrderSweep({ client, email: emailDeps([]) });
    expect(result!.failed).toBeGreaterThanOrEqual(1);
    expect((await db.tremendousOrder.findUniqueOrThrow({ where: { id: a.order.id } })).status).toBe("approved");
    expect((await db.tremendousOrder.findUniqueOrThrow({ where: { id: b.order.id } })).status).toBe("delivered");
  });

  it("a stuck `creating` order is skipped (no Tremendous id to ask about)", async () => {
    const [player, admin] = await Promise.all([newTrackedUser(), newTrackedUser()]);
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "creating", tremendousOrderId: "pending:zzz", createdAt: hoursAgo(1) });
    const client = fakeClient();
    client.get.mockRejectedValue(new TremendousApiError(404, "not mine", null));
    const result = await runStuckOrderSweep({ client });
    expect(result!.skippedCreating).toBeGreaterThanOrEqual(1);
    expect(client.get.mock.calls.some((c) => String(c[0]).includes("pending:"))).toBe(false);
    expect((await db.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("creating");
  });
});
