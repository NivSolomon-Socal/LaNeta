import { randomUUID } from "node:crypto";
import { vi, type Mock } from "vitest";
import type { TremendousOrderStatus } from "@laneta/db";
import { cleanupUsers, db, newUser, stationAt } from "../rewards/test-utils";
import type { RemoteOrder } from "./mappers";
import type { TremendousClient } from "./client";

// Test-only helpers. Tests use the seeded stations and never change them.
export { db, newUser, cleanupUsers };

const eventIds: string[] = [];
const userIds: string[] = [];

export function setEnv(): void {
  process.env.TREMENDOUS_API_KEY = "test-key";
  process.env.TREMENDOUS_FUNDING_SOURCE_ID = "fs-test";
  process.env.TREMENDOUS_CAMPAIGN_ID = "camp-test";
  process.env.TREMENDOUS_BASE_URL = "https://tremendous.test/api/v2";
  process.env.TREMENDOUS_WEBHOOK_SECRET = "whsec-test";
  delete process.env.TREMENDOUS_MAX_AMOUNT;
  delete process.env.TREMENDOUS_LOW_BALANCE_CENTS;
  delete process.env.TREMENDOUS_DELIVERY_METHOD;
}

export function clearEnv(): void {
  for (const key of Object.keys(process.env)) if (key.startsWith("TREMENDOUS_")) delete process.env[key];
}

/** A user, tracked so cleanup can remove their orders first (orders restrict deleting their user). */
export async function newTrackedUser() {
  const user = await newUser();
  userIds.push(user.id);
  return user;
}

export async function cleanup(): Promise<void> {
  await db.tremendousOrder.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { createdByAdminId: { in: userIds } }] } });
  await db.tremendousWebhookEvent.deleteMany({ where: { eventId: { in: eventIds.splice(0) } } });
  userIds.splice(0);
  await cleanupUsers();
}

export function trackEvent(): string {
  const id = `evt_test_${randomUUID()}`;
  eventIds.push(id);
  return id;
}

/** A user with the 100-peso station claimed. */
export async function claimedStation(userId: string, pointsRequired = 100) {
  const station = await stationAt(pointsRequired);
  return db.userStation.create({
    data: { userId, stationId: station.id, status: "claimed", unlockedAt: new Date(), claimedAt: new Date() },
  });
}

/** An order written directly, with its own ids. */
export async function makeOrder(fields: {
  userId: string;
  adminId: string;
  status: TremendousOrderStatus;
  userStationId?: string | null;
  createdAt?: Date;
  approvedAt?: Date | null;
  lastWebhookAt?: Date | null;
  approvalId?: string | null;
  tremendousOrderId?: string;
  tremendousRewardId?: string | null;
  externalId?: string;
}) {
  const id = randomUUID();
  return db.tremendousOrder.create({
    data: {
      userStationId: fields.userStationId ?? null,
      userId: fields.userId,
      createdByAdminId: fields.adminId,
      status: fields.status,
      tremendousOrderId: fields.tremendousOrderId ?? `ORD_${id}`,
      tremendousRewardId: fields.tremendousRewardId ?? null,
      approvalId: fields.approvalId ?? null,
      externalId: fields.externalId ?? id,
      fundingSourceId: "fs-test",
      campaignId: "camp-test",
      amount: 100,
      recipientEmail: "player@example.com",
      createdAt: fields.createdAt,
      approvedAt: fields.approvedAt ?? null,
      lastWebhookAt: fields.lastWebhookAt ?? null,
    },
  });
}

export interface FakeClient extends TremendousClient {
  get: Mock<(path: string, label: string) => Promise<any>>;
  post: Mock<(path: string, body: unknown, label: string) => Promise<any>>;
}

/** A client whose balance lookup answers "plenty of MXN" unless a test says otherwise. */
export function fakeClient(): FakeClient {
  const client: FakeClient = { get: vi.fn(), post: vi.fn() } as unknown as FakeClient;
  client.get.mockImplementation(async (path: string) => {
    if (path.startsWith("/funding_sources/")) return fundingSource({ available_cents: 5_000_000, currency_code: "MXN" });
    throw new Error(`unexpected GET ${path}`);
  });
  return client;
}

export function fundingSource(meta: Record<string, unknown>) {
  return { funding_source: { method: "balance", meta } };
}

export function remoteOrder(over: Partial<RemoteOrder> = {}): RemoteOrder {
  return {
    id: `ORD_${randomUUID()}`,
    status: "PENDING APPROVAL",
    approval: { id: "APR_1", status: "pending" },
    rewards: [{ id: `REW_${randomUUID()}`, delivery: { status: "SCHEDULED" } }],
    ...over,
  };
}
