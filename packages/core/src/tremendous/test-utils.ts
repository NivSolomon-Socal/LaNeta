import { randomUUID } from "node:crypto";
import { vi, type Mock } from "vitest";
import { createPrismaClient, Prisma, type TremendousOrderStatus } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { createUserFromClerk } from "../users/service";
import type { RemoteOrder } from "./mappers";
import type { TremendousClient } from "./client";

// Test-only helpers, independent of the rewards branch (#32). The test
// database is shared with other workspaces' tests: never change a station
// that exists.

export const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];

export async function newUser() {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const { user } = await createUserFromClerk(
    { clerkId, email: `${clerkId}@example.com`, firstName: "", lastName: "", imageUrl: "", signupMethod: "email" },
    db,
  );
  return user;
}

export async function cleanupUsers(): Promise<void> {
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
}

/**
 * The 100-point station. Reused when it exists (the rewards seed, #32, creates
 * it); otherwise created with exactly the seed's values, so whichever runs
 * first, the row is the same. A parallel create that loses the unique index
 * reads the winner's row.
 */
export async function station100() {
  const existing = await db.rewardStation.findUnique({ where: { pointsRequired: 100 } });
  if (existing) return existing;
  try {
    return await db.rewardStation.create({
      data: { name: "Estacion 1 · 100 MXN", description: "Tarjeta de regalo de 100 MXN", pointsRequired: 100, prizeName: "100 MXN prepaid card", sortOrder: 0 },
    });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    return db.rewardStation.findUniqueOrThrow({ where: { pointsRequired: 100 } });
  }
}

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
export async function claimedStation(userId: string) {
  const station = await station100();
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
