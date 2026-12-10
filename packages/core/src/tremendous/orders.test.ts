import { Prisma } from "@laneta/db";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TremendousApiError } from "./client";
import {
  approveSend,
  clearBalanceCache,
  createOrderForClaim,
  decorateOrder,
  ensureSufficientBalance,
  findStuckOrders,
  getBalance,
  getOrderForClaim,
  markDeliveredManually,
  rejectClaim,
  syncOrderStatus,
  toWholeAmount,
  updateAdminNotes,
  validateAmount,
} from "./orders";
import {
  claimedStation,
  cleanup,
  clearEnv,
  db,
  fakeClient,
  fundingSource,
  makeOrder,
  newTrackedUser,
  remoteOrder,
  setEnv,
} from "./test-utils";

beforeEach(() => {
  setEnv();
  clearBalanceCache();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  clearEnv();
  await cleanup();
});
afterAll(() => db.$disconnect());

async function setup() {
  const [player, admin] = await Promise.all([newTrackedUser(), newTrackedUser()]);
  const station = await claimedStation(player.id);
  return { player, admin, station, client: fakeClient() };
}

const stationRow = (id: string) => db.userStation.findUniqueOrThrow({ where: { id } });
const orderRow = (id: string) => db.tremendousOrder.findUniqueOrThrow({ where: { id } });

describe("amounts", () => {
  it("rounds points up to whole pesos", () => {
    expect(toWholeAmount(new Prisma.Decimal("100"))).toBe(100);
    expect(toWholeAmount(new Prisma.Decimal("100.01"))).toBe(101);
    expect(toWholeAmount(new Prisma.Decimal("99.5"))).toBe(100);
  });

  it("validateAmount: whole pesos from 1 to the maximum", () => {
    expect(validateAmount(1, 10_000)).toBe(1);
    expect(validateAmount(10_000, 10_000)).toBe(10_000);
    for (const bad of [0, -5, Number.NaN, Infinity, "100", null, undefined, 0.5, 100.5]) {
      expect(() => validateAmount(bad, 10_000)).toThrowError(expect.objectContaining({ statusCode: 400 }));
    }
    expect(() => validateAmount(10_001, 10_000)).toThrowError(expect.objectContaining({ statusCode: 400, message: expect.stringContaining("exceeds") }));
  });

  it("the maximum comes from TREMENDOUS_MAX_AMOUNT (default 10000)", () => {
    expect(validateAmount(10_000)).toBe(10_000);
    process.env.TREMENDOUS_MAX_AMOUNT = "500";
    expect(() => validateAmount(501)).toThrow(/exceeds/);
    process.env.TREMENDOUS_MAX_AMOUNT = "garbage";
    expect(validateAmount(10_000)).toBe(10_000);
  });
});

describe("balance", () => {
  it("reads cents, falls back to a decimal amount, flags a low balance and caches for a minute", async () => {
    const client = fakeClient();
    client.get.mockResolvedValue(fundingSource({ available_cents: 50_000, currency_code: "MXN" }));
    await expect(getBalance({ client })).resolves.toEqual({ availableCents: 50_000, currency: "MXN", lowBalance: true, method: "balance" });
    await getBalance({ client });
    expect(client.get).toHaveBeenCalledTimes(1);

    clearBalanceCache();
    client.get.mockResolvedValue(fundingSource({ available: 2500.5 }));
    await expect(getBalance({ client })).resolves.toMatchObject({ availableCents: 250_050, currency: null, lowBalance: false });
  });

  it("the low-balance line is TREMENDOUS_LOW_BALANCE_CENTS", async () => {
    process.env.TREMENDOUS_LOW_BALANCE_CENTS = "10";
    const client = fakeClient();
    client.get.mockResolvedValue(fundingSource({ available_cents: 50, currency_code: "MXN" }));
    expect((await getBalance({ client })).lowBalance).toBe(false);
  });

  it("a lookup failure is a 502", async () => {
    const client = fakeClient();
    client.get.mockRejectedValue(new TremendousApiError(500, "down", null));
    await expect(getBalance({ client })).rejects.toMatchObject({ statusCode: 502 });
  });

  it("402 when the balance can't cover the amount plus 5%", async () => {
    const client = fakeClient();
    client.get.mockResolvedValue(fundingSource({ available_cents: 10_400, currency_code: "MXN" }));
    await expect(ensureSufficientBalance(100, { client })).rejects.toMatchObject({ statusCode: 402, message: expect.stringContaining("Insufficient") });
    clearBalanceCache();
    client.get.mockResolvedValue(fundingSource({ available_cents: 10_500, currency_code: "MXN" }));
    await expect(ensureSufficientBalance(100, { client })).resolves.toBeUndefined();
  });

  it("a balance in another currency (USD paying MXN rewards), an unknown currency or a failed lookup is skipped: Tremendous decides", async () => {
    const client = fakeClient();
    client.get.mockResolvedValue(fundingSource({ available_cents: 1, currency_code: "USD" }));
    await expect(ensureSufficientBalance(100, { client })).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("funding source is in USD"));

    clearBalanceCache();
    client.get.mockResolvedValue(fundingSource({ available_cents: 1 }));
    await expect(ensureSufficientBalance(100, { client })).resolves.toBeUndefined();

    clearBalanceCache();
    client.get.mockRejectedValue(new Error("network"));
    await expect(ensureSufficientBalance(100, { client })).resolves.toBeUndefined();
  });
});

describe("createOrderForClaim", () => {
  it("creates the order: the row first, then Tremendous, then the answer is saved", async () => {
    const { player, admin, station, client } = await setup();
    const remote = remoteOrder({ id: "ORD_A", rewards: [{ id: "REW_A", delivery: { status: "SCHEDULED", meta: { scheduled_date: "2026-05-01T00:00:00Z" } } }] });
    client.post.mockResolvedValue({ order: remote });

    const result = await createOrderForClaim(station.id, admin.id, { client });

    expect(result.created).toBe(true);
    expect(result.order).toMatchObject({
      status: "pending_approval",
      tremendousOrderId: "ORD_A",
      tremendousRewardId: "REW_A",
      approvalId: "APR_1",
      amount: 100,
      currency: "MXN",
      recipientEmail: player.email,
      createdByAdminId: admin.id,
      userStationId: station.id,
      fundingSourceId: "fs-test",
      campaignId: "camp-test",
      deliveryMethod: "EMAIL",
    });
    expect(result.order.estimatedDeliveryAt?.toISOString()).toBe("2026-05-01T00:00:00.000Z");
    expect(result.order.rawCreateResponse).toMatchObject({ id: "ORD_A" });
    expect(result.outcome?.changed).toBe(true);

    const [path, body, label] = client.post.mock.calls[0]!;
    expect(path).toBe("/orders");
    expect(label).toBe("create-order");
    expect(body).toEqual({
      external_id: result.order.externalId,
      payment: { funding_source_id: "fs-test" },
      reward: {
        campaign_id: "camp-test",
        recipient: { name: player.email, email: player.email },
        value: { denomination: 100, currency_code: "MXN" },
        delivery: { method: "EMAIL" },
      },
    });
    expect((await stationRow(station.id)).status).toBe("claimed");
  });

  it("an order with no approval step is approved straight away", async () => {
    const { admin, station, client } = await setup();
    client.post.mockResolvedValue({ order: remoteOrder({ status: "EXECUTED", approval: null }) });
    const { order } = await createOrderForClaim(station.id, admin.id, { client });
    expect(order.status).toBe("approved");
  });

  it("an API failure leaves the row `creating`; the next try resumes it with the same external id", async () => {
    const { admin, station, client } = await setup();
    client.post.mockRejectedValueOnce(new TremendousApiError(500, "boom", { errors: { message: "boom" } }));
    await expect(createOrderForClaim(station.id, admin.id, { client })).rejects.toMatchObject({
      statusCode: 502,
      message: "Tremendous create order failed (500): boom",
    });
    const stuck = await db.tremendousOrder.findUniqueOrThrow({ where: { userStationId: station.id } });
    expect(stuck.status).toBe("creating");
    expect(stuck.tremendousOrderId).toBe(`pending:${stuck.externalId}`);

    client.post.mockResolvedValueOnce({ order: remoteOrder({ id: "ORD_B" }) });
    const { order } = await createOrderForClaim(station.id, admin.id, { client });
    expect(order.id).toBe(stuck.id);
    expect(order.externalId).toBe(stuck.externalId);
    expect(order.status).toBe("pending_approval");
    expect(order.tremendousOrderId).toBe("ORD_B");
    expect(await db.tremendousOrder.count({ where: { userStationId: station.id } })).toBe(1);
    expect(client.post.mock.calls[1]![1]).toMatchObject({ external_id: stuck.externalId });
  });

  it("a 402 from Tremendous stays a 402", async () => {
    const { admin, station, client } = await setup();
    client.post.mockRejectedValue(new TremendousApiError(402, "no funds", null));
    await expect(createOrderForClaim(station.id, admin.id, { client })).rejects.toMatchObject({ statusCode: 402 });
  });

  it("an order already past `creating` is returned without calling Tremendous", async () => {
    const { player, admin, station, client } = await setup();
    const existing = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id });
    const result = await createOrderForClaim(station.id, admin.id, { client });
    expect(result).toMatchObject({ created: false, order: { id: existing.id } });
    expect(client.post).not.toHaveBeenCalled();
    expect(client.get).not.toHaveBeenCalled();
  });

  it("404 for an unknown claim; 400 unless the station is claimed", async () => {
    const { admin, station, client } = await setup();
    await expect(createOrderForClaim("00000000-0000-4000-8000-000000000000", admin.id, { client })).rejects.toMatchObject({ statusCode: 404 });
    await db.userStation.update({ where: { id: station.id }, data: { status: "available" } });
    await expect(createOrderForClaim(station.id, admin.id, { client })).rejects.toMatchObject({
      statusCode: 400,
      message: "Cannot approve-claim station with status: available",
    });
    expect(client.post).not.toHaveBeenCalled();
  });

  it("an amount above the maximum is refused before anything is stored", async () => {
    const { admin, station, client } = await setup();
    process.env.TREMENDOUS_MAX_AMOUNT = "50";
    await expect(createOrderForClaim(station.id, admin.id, { client })).rejects.toMatchObject({ statusCode: 400 });
    expect(await db.tremendousOrder.count({ where: { userStationId: station.id } })).toBe(0);
  });

  it("an insufficient balance is a 402 and nothing is stored", async () => {
    const { admin, station, client } = await setup();
    client.get.mockResolvedValue(fundingSource({ available_cents: 100, currency_code: "MXN" }));
    await expect(createOrderForClaim(station.id, admin.id, { client })).rejects.toMatchObject({ statusCode: 402 });
    expect(await db.tremendousOrder.count({ where: { userStationId: station.id } })).toBe(0);
    expect(client.post).not.toHaveBeenCalled();
  });

  it("a missing setting is a 500", async () => {
    const { admin, station, client } = await setup();
    delete process.env.TREMENDOUS_CAMPAIGN_ID;
    await expect(createOrderForClaim(station.id, admin.id, { client })).rejects.toMatchObject({ statusCode: 500 });
  });

  it("two parallel approvals make one order and use one external id", async () => {
    const { admin, station, client } = await setup();
    client.post.mockResolvedValue({ order: remoteOrder({ id: "ORD_P" }) });
    const results = await Promise.all([createOrderForClaim(station.id, admin.id, { client }), createOrderForClaim(station.id, admin.id, { client })]);
    expect(await db.tremendousOrder.count({ where: { userStationId: station.id } })).toBe(1);
    expect(new Set(client.post.mock.calls.map((c) => (c[1] as { external_id: string }).external_id)).size).toBe(1);
    expect(results.every((r) => r.order.id === results[0]!.order.id)).toBe(true);
  });
});

describe("approveSend", () => {
  async function pending() {
    const ctx = await setup();
    const order = await makeOrder({ userId: ctx.player.id, adminId: ctx.admin.id, status: "pending_approval", userStationId: ctx.station.id, approvalId: "APR_9" });
    return { ...ctx, order };
  }

  it("approves at Tremendous, then records the order and who approved", async () => {
    const { admin, station, order, client } = await pending();
    client.post.mockResolvedValue({});
    const outcome = await approveSend(station.id, admin.id, { client });
    expect(client.post).toHaveBeenCalledWith("/order_approvals/APR_9/approve", {}, "approve-order");
    expect(outcome.changed).toBe(true);
    expect(await orderRow(order.id)).toMatchObject({ status: "approved", approvedByAdminId: admin.id });
    expect((await orderRow(order.id)).approvedAt).toBeInstanceOf(Date);
  });

  it("only a pending_approval order; a second approval is refused", async () => {
    const { admin, station, client } = await pending();
    client.post.mockResolvedValue({});
    await approveSend(station.id, admin.id, { client });
    await expect(approveSend(station.id, admin.id, { client })).rejects.toMatchObject({
      statusCode: 400,
      message: "Cannot approve-send order with status: approved",
    });
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it("404 without an order; 400 without an approval id", async () => {
    const { admin, station, order, client } = await pending();
    await db.tremendousOrder.update({ where: { id: order.id }, data: { approvalId: null } });
    await expect(approveSend(station.id, admin.id, { client })).rejects.toMatchObject({ statusCode: 400 });
    await expect(approveSend("00000000-0000-4000-8000-000000000000", admin.id, { client })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("an API failure is a 502 and the order stays pending", async () => {
    const { admin, station, order, client } = await pending();
    client.post.mockRejectedValue(new TremendousApiError(500, "down", null));
    await expect(approveSend(station.id, admin.id, { client })).rejects.toMatchObject({ statusCode: 502 });
    expect((await orderRow(order.id)).status).toBe("pending_approval");
  });

  it("a webhook that approved it meanwhile isn't overwritten: the approver stays unset", async () => {
    const { admin, station, order, client } = await pending();
    client.post.mockImplementation(async () => {
      await db.tremendousOrder.update({ where: { id: order.id }, data: { status: "delivered" } });
      return {};
    });
    const outcome = await approveSend(station.id, admin.id, { client });
    expect(outcome.changed).toBe(false);
    expect(await orderRow(order.id)).toMatchObject({ status: "delivered", approvedByAdminId: null });
  });
});

describe("rejectClaim", () => {
  it("without an order: the station goes back to available with the reason", async () => {
    const { admin, station, client } = await setup();
    const result = await rejectClaim(station.id, admin.id, "Not eligible", { client });
    expect(result.tremendousOrderId).toBeNull();
    expect(await stationRow(station.id)).toMatchObject({ status: "available", claimedAt: null, rejectionReason: "Not eligible" });
    expect((await stationRow(station.id)).rejectedAt).toBeInstanceOf(Date);
    expect(client.post).not.toHaveBeenCalled();
  });

  it("a blank reason becomes 'Admin rejection'", async () => {
    const { admin, station, client } = await setup();
    await rejectClaim(station.id, admin.id, "  ", { client });
    expect((await stationRow(station.id)).rejectionReason).toBe("Admin rejection");
  });

  it("with a pending order: rejects the approval, cancels and detaches the order, frees the station", async () => {
    const { player, admin, station, client } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "pending_approval", userStationId: station.id, approvalId: "APR_R", tremendousOrderId: "ORD_R" });
    client.post.mockResolvedValue({});

    const result = await rejectClaim(station.id, admin.id, "Duplicate account", { client });

    expect(client.post).toHaveBeenCalledWith("/order_approvals/APR_R/reject", {}, "reject-order");
    expect(result).toMatchObject({ tremendousOrderId: "ORD_R", claim: { clerkId: player.clerkId, stationId: station.stationId } });
    expect(await orderRow(order.id)).toMatchObject({ status: "canceled", failedReason: "Duplicate account", userStationId: null });
    expect(await stationRow(station.id)).toMatchObject({ status: "available", rejectionReason: "Duplicate account" });
  });

  it("the player can claim again after a rejection (a new order can use the freed link)", async () => {
    const { player, admin, station, client } = await setup();
    await makeOrder({ userId: player.id, adminId: admin.id, status: "pending_approval", userStationId: station.id, approvalId: "APR_R" });
    client.post.mockResolvedValue({});
    await rejectClaim(station.id, admin.id, "x", { client });
    await db.userStation.update({ where: { id: station.id }, data: { status: "claimed", claimedAt: new Date() } });
    client.post.mockResolvedValue({ order: remoteOrder({ id: "ORD_NEW" }) });
    const { order } = await createOrderForClaim(station.id, admin.id, { client });
    expect(order).toMatchObject({ status: "pending_approval", tremendousOrderId: "ORD_NEW" });
  });

  it("still cancels locally when Tremendous refuses the rejection", async () => {
    const { player, admin, station, client } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "pending_approval", userStationId: station.id, approvalId: "APR_R" });
    client.post.mockRejectedValue(new TremendousApiError(500, "down", null));
    await rejectClaim(station.id, admin.id, "x", { client });
    expect((await orderRow(order.id)).status).toBe("canceled");
    expect((await stationRow(station.id)).status).toBe("available");
  });

  it("a failed delivery can be rejected (no Tremendous call: nothing is pending)", async () => {
    const { player, admin, station, client } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "delivery_failed", userStationId: station.id, approvalId: "APR_R" });
    await rejectClaim(station.id, admin.id, "Bad address", { client });
    expect(client.post).not.toHaveBeenCalled();
    expect((await orderRow(order.id)).status).toBe("canceled");
  });

  it.each(["approved", "delivered", "creating", "canceled"] as const)("refuses an order that is %s", async (status) => {
    const { player, admin, station, client } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status, userStationId: station.id });
    await expect(rejectClaim(station.id, admin.id, "x", { client })).rejects.toMatchObject({ statusCode: 400 });
    expect((await orderRow(order.id)).status).toBe(status);
    expect((await stationRow(station.id)).status).toBe("claimed");
  });

  it("only a claimed station: a fulfilled one is not flipped back", async () => {
    const { admin, station, client } = await setup();
    await db.userStation.update({ where: { id: station.id }, data: { status: "fulfilled", fulfilledAt: new Date() } });
    await expect(rejectClaim(station.id, admin.id, "x", { client })).rejects.toMatchObject({
      statusCode: 400,
      message: "Cannot reject a claim with status: fulfilled",
    });
    expect((await stationRow(station.id)).status).toBe("fulfilled");
  });

  it("404 for an unknown claim", async () => {
    const { admin, client } = await setup();
    await expect(rejectClaim("00000000-0000-4000-8000-000000000000", admin.id, "x", { client })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("syncOrderStatus", () => {
  it("a delivered answer fulfils the station, like a webhook (laneta-server's sync only wrote the status)", async () => {
    const { player, admin, station, client } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id, tremendousOrderId: "ORD_S" });
    const remote = remoteOrder({ id: "ORD_S", status: "EXECUTED", approval: null, rewards: [{ id: "R", delivery: { status: "SUCCEEDED" } }] });
    client.get.mockResolvedValue({ order: remote });

    const outcome = await syncOrderStatus("ORD_S", { client });

    expect(client.get).toHaveBeenCalledWith("/orders/ORD_S", "sync-order");
    expect(outcome).toMatchObject({ changed: true, previousStatus: "approved" });
    const saved = await orderRow(order.id);
    expect(saved).toMatchObject({ status: "delivered" });
    expect(saved.deliveredAt).toBeInstanceOf(Date);
    expect(saved.rawCreateResponse).toMatchObject({ id: "ORD_S" });
    expect(await stationRow(station.id)).toMatchObject({ status: "fulfilled" });
  });

  it("a failed delivery stores the reason and keeps the claim", async () => {
    const { player, admin, station, client } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id, tremendousOrderId: "ORD_F" });
    client.get.mockResolvedValue({ order: remoteOrder({ id: "ORD_F", approval: null, rewards: [{ delivery: { status: "FAILED", meta: { failure_reason: "mailbox full" } } }] }) });
    await syncOrderStatus("ORD_F", { client });
    expect(await orderRow(order.id)).toMatchObject({ status: "delivery_failed", failedReason: "mailbox full", userStationId: station.id });
    expect((await stationRow(station.id)).status).toBe("claimed");
  });

  it("never moves a delivered order backwards", async () => {
    const { player, admin, station, client } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "delivered", userStationId: station.id, tremendousOrderId: "ORD_D" });
    client.get.mockResolvedValue({ order: remoteOrder({ id: "ORD_D" }) });
    const outcome = await syncOrderStatus("ORD_D", { client });
    expect(outcome?.changed).toBe(false);
    expect((await orderRow(order.id)).status).toBe("delivered");
  });

  it("null for an unknown order (no API call), a placeholder id, or a state we don't map", async () => {
    const { player, admin, client } = await setup();
    expect(await syncOrderStatus("ORD_NOPE", { client })).toBeNull();
    expect(await syncOrderStatus("pending:abc", { client })).toBeNull();
    expect(client.get).not.toHaveBeenCalled();

    await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", tremendousOrderId: "ORD_W" });
    client.get.mockResolvedValue({ order: { id: "ORD_W", status: "WEIRD" } });
    expect(await syncOrderStatus("ORD_W", { client })).toBeNull();
  });

  it("an API failure is a 502", async () => {
    const { player, admin, client } = await setup();
    await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", tremendousOrderId: "ORD_E" });
    client.get.mockRejectedValue(new TremendousApiError(500, "down", null));
    await expect(syncOrderStatus("ORD_E", { client })).rejects.toMatchObject({ statusCode: 502 });
  });
});

describe("markDeliveredManually", () => {
  it.each(["approved", "delivery_failed", "flagged"] as const)("closes a %s order: delivered, who and why recorded, station fulfilled", async (status) => {
    const { player, admin, station } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status, userStationId: station.id });
    const outcome = await markDeliveredManually(station.id, admin.id, "  Sent the card by hand  ");
    expect(outcome.changed).toBe(true);
    expect(await orderRow(order.id)).toMatchObject({ status: "delivered", manuallyMarkedBy: admin.id, manualOverrideReason: "Sent the card by hand" });
    expect((await orderRow(order.id)).manuallyMarkedAt).toBeInstanceOf(Date);
    expect(await stationRow(station.id)).toMatchObject({ status: "fulfilled" });
  });

  it.each(["creating", "pending_approval", "canceled", "order_failed", "delivered"] as const)("refuses a %s order", async (status) => {
    const { player, admin, station } = await setup();
    await makeOrder({ userId: player.id, adminId: admin.id, status, userStationId: station.id });
    await expect(markDeliveredManually(station.id, admin.id, "why")).rejects.toMatchObject({ statusCode: 400 });
    expect((await stationRow(station.id)).status).toBe("claimed");
  });

  it("needs a reason; 404 without an order; the reason is cut at 1000 characters", async () => {
    const { player, admin, station } = await setup();
    await expect(markDeliveredManually(station.id, admin.id, "   ")).rejects.toMatchObject({ statusCode: 400 });
    await expect(markDeliveredManually(station.id, admin.id, undefined)).rejects.toMatchObject({ statusCode: 400 });
    await expect(markDeliveredManually(station.id, admin.id, "why")).rejects.toMatchObject({ statusCode: 404 });
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id });
    await markDeliveredManually(station.id, admin.id, "x".repeat(1500));
    expect((await orderRow(order.id)).manualOverrideReason).toHaveLength(1000);
  });
});

describe("admin helpers", () => {
  it("updateAdminNotes: saves, clears with null, cuts at 4000 characters, 404 without an order", async () => {
    const { player, admin, station } = await setup();
    await expect(updateAdminNotes(station.id, "x")).rejects.toMatchObject({ statusCode: 404 });
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id });
    expect((await updateAdminNotes(station.id, "called the player")).adminNotes).toBe("called the player");
    expect((await updateAdminNotes(station.id, "y".repeat(5000))).adminNotes).toHaveLength(4000);
    expect((await updateAdminNotes(station.id, null)).adminNotes).toBeNull();
    expect((await orderRow(order.id)).adminNotes).toBeNull();
  });

  it("getOrderForClaim adds the redeem link, the dashboard link and the stale flag; null without an order", async () => {
    const { player, admin, station } = await setup();
    expect(await getOrderForClaim(station.id)).toBeNull();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "approved", userStationId: station.id, tremendousOrderId: "ORD_V", approvedAt: new Date(Date.now() - 3_600_000) });
    await db.tremendousOrder.update({ where: { id: order.id }, data: { rawCreateResponse: { rewards: [{ delivery: { link: "https://redeem" } }] } } });
    expect(await getOrderForClaim(station.id)).toMatchObject({
      redeemUrl: "https://redeem",
      dashboardUrl: "https://app.tremendous.com/orders/ORD_V",
      isStale: true,
    });
  });

  it("decorateOrder gives no dashboard link for a placeholder id", async () => {
    const { player, admin } = await setup();
    const order = await makeOrder({ userId: player.id, adminId: admin.id, status: "creating", tremendousOrderId: "pending:abc" });
    expect(decorateOrder(order).dashboardUrl).toBeNull();
  });
});

describe("findStuckOrders", () => {
  it("finds creating > 5 min, pending_approval > 24 h, approved > 15 min without a webhook; oldest first", async () => {
    const { player, admin } = await setup();
    const now = new Date("2026-04-28T12:00:00Z");
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const min = 60_000;
    const hour = 60 * min;
    const make = (status: Parameters<typeof makeOrder>[0]["status"], extra: Partial<Parameters<typeof makeOrder>[0]> = {}) =>
      makeOrder({ userId: player.id, adminId: admin.id, status, createdAt: ago(2 * hour), ...extra });

    const stuck = {
      creating: await make("creating", { createdAt: ago(6 * min) }),
      pending: await make("pending_approval", { createdAt: ago(25 * hour) }),
      approvedNoWebhook: await make("approved", { approvedAt: ago(16 * min) }),
      approvedOldWebhook: await make("approved", { approvedAt: ago(hour), lastWebhookAt: ago(16 * min) }),
    };
    const fine = [
      await make("creating", { createdAt: ago(4 * min) }),
      await make("pending_approval", { createdAt: ago(23 * hour) }),
      await make("approved", { approvedAt: ago(10 * min) }),
      await make("approved", { approvedAt: ago(hour), lastWebhookAt: ago(5 * min) }),
      await make("delivered", { createdAt: ago(100 * hour) }),
      await make("canceled", { createdAt: ago(100 * hour) }),
    ];

    const found = (await findStuckOrders({ now })).filter((o) => o.userId === player.id);
    expect(found.map((o) => o.id).sort()).toEqual(Object.values(stuck).map((o) => o.id).sort());
    expect(found.some((o) => fine.some((f) => f.id === o.id))).toBe(false);
    expect(found.map((o) => o.createdAt.getTime())).toEqual([...found.map((o) => o.createdAt.getTime())].sort((a, b) => a - b));
  });
});
