import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const realtime = vi.hoisted(() => ({ emitToAdmins: vi.fn() }));
vi.mock("../realtime", () => realtime);

import type { EmailSender, OutgoingEmail } from "../email/sender";
import { emitOrderUpdated, notifyOrderChange } from "./notify";
import { markDeliveredManually } from "./orders";
import { handleWebhookEvent } from "./webhook";
import { claimedStation, cleanup, clearEnv, db, makeOrder, newTrackedUser, setEnv } from "./test-utils";

beforeEach(() => {
  setEnv();
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  realtime.emitToAdmins.mockClear();
  clearEnv();
  delete process.env.UNSUBSCRIBE_SECRET;
  await cleanup();
});
afterAll(() => db.$disconnect());

function fake() {
  const calls: { email: OutgoingEmail; idempotencyKey?: string }[] = [];
  const sender: EmailSender = {
    async send(email, options) {
      calls.push({ email, idempotencyKey: options?.idempotencyKey });
      return { ok: true, id: `re_${randomUUID()}` };
    },
  };
  return { calls, deps: { db, sender, retry: { backoffMs: [0], attemptTimeoutMs: 200 } } };
}

async function approvedOrder() {
  const [player, admin] = await Promise.all([newTrackedUser(), newTrackedUser()]);
  const station = await claimedStation(player.id);
  const orderId = `ORD_${randomUUID()}`;
  const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id, tremendousOrderId: orderId });
  return { player, admin, station, order, orderId };
}
const delivered = (orderId: string) => ({ id: "e", event: "REWARDS.DELIVERY.SUCCEEDED", payload: { order: { id: orderId } } });

describe("notifyOrderChange", () => {
  it("emails the player once when Tremendous delivers", async () => {
    const { player, order, orderId } = await approvedOrder();
    const { calls, deps } = fake();
    const handled = await handleWebhookEvent(delivered(orderId), db);
    if (handled.status !== "applied") throw new Error("expected applied");

    await notifyOrderChange(handled.outcome, deps);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.email.to).toBe(player.email);
    expect(calls[0]!.idempotencyKey).toBe(`reward_delivered:${order.id}`);
    expect(calls[0]!.email.html).toContain("100 MXN");
    expect(calls[0]!.email.html).toContain("player@example.com");
  });

  it("a repeated event changes nothing, so nothing is sent again", async () => {
    const { orderId } = await approvedOrder();
    const { calls, deps } = fake();
    for (let i = 0; i < 3; i++) {
      const handled = await handleWebhookEvent(delivered(orderId), db);
      if (handled.status === "applied") await notifyOrderChange(handled.outcome, deps);
    }
    expect(calls).toHaveLength(1);
  });

  it("no email for other changes, for an order an admin closed by hand, or when nothing changed", async () => {
    const { admin, station, orderId } = await approvedOrder();
    const { calls, deps } = fake();

    const flagged = await handleWebhookEvent({ event: "REWARDS.FLAGGED", payload: { order: { id: orderId } } }, db);
    if (flagged.status === "applied") await notifyOrderChange(flagged.outcome, deps);

    const manual = await markDeliveredManually(station.id, admin.id, "sent by hand");
    await notifyOrderChange(manual, deps);

    await notifyOrderChange({ ...manual, changed: false }, deps);
    expect(calls).toHaveLength(0);
  });

  it("an order already detached from its station has nobody to email", async () => {
    const { order } = await approvedOrder();
    const { calls, deps } = fake();
    const row = await db.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } });
    await notifyOrderChange({ order: { ...row, status: "delivered" }, previousStatus: "approved", changed: true, claim: null }, deps);
    expect(calls).toHaveLength(0);
  });
});

describe("tremendous:order:updated", () => {
  it("goes to the admin room on every change, with laneta-server's payload", async () => {
    const { station, orderId } = await approvedOrder();
    const { deps } = fake();
    const handled = await handleWebhookEvent(delivered(orderId), db);
    if (handled.status !== "applied") throw new Error("expected applied");
    await notifyOrderChange(handled.outcome, deps);
    expect(realtime.emitToAdmins).toHaveBeenCalledTimes(1);
    expect(realtime.emitToAdmins).toHaveBeenCalledWith("tremendous:order:updated", { userStationId: station.id, tremendousOrderId: orderId, status: "delivered" });
  });

  it("also for changes that send no email (flagged, closed by hand), never when nothing changed", async () => {
    const { admin, station, orderId } = await approvedOrder();
    const { deps } = fake();
    const flagged = await handleWebhookEvent({ event: "REWARDS.FLAGGED", payload: { order: { id: orderId } } }, db);
    if (flagged.status === "applied") await notifyOrderChange(flagged.outcome, deps);
    const manual = await markDeliveredManually(station.id, admin.id, "sent by hand");
    await notifyOrderChange(manual, deps);
    await notifyOrderChange({ ...manual, changed: false }, deps);
    expect(realtime.emitToAdmins.mock.calls.map(([, data]) => (data as { status: string }).status)).toEqual(["flagged", "delivered"]);
  });

  it("uses the claim's station when the order was detached from it", async () => {
    const { order, station } = await approvedOrder();
    const row = await db.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } });
    const claim = { userStationId: station.id } as never;
    await notifyOrderChange({ order: { ...row, userStationId: null, status: "canceled" }, previousStatus: "approved", changed: true, claim }, fake().deps);
    expect(realtime.emitToAdmins).toHaveBeenCalledWith("tremendous:order:updated", expect.objectContaining({ userStationId: station.id, status: "canceled" }));
  });

  it("emitOrderUpdated sends the given payload as is", () => {
    emitOrderUpdated({ userStationId: "us1", tremendousOrderId: null, status: "rejected" });
    expect(realtime.emitToAdmins).toHaveBeenCalledWith("tremendous:order:updated", { userStationId: "us1", tremendousOrderId: null, status: "rejected" });
  });
});
