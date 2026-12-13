import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { Prisma } from "@laneta/db";
import { testDb } from "@/test/helpers";

/** Test helpers for the Tremendous routes. */

/** What the fake Resend received (the reward-delivered email). */
export const delivered = {
  sent: [] as { to: string | string[]; subject: string; idempotencyKey?: string }[],
  reset() {
    this.sent = [];
  },
};

/**
 * For vi.mock("@laneta/core/tremendous"): the real module, except that the
 * delivered email goes to a fake sender instead of Resend.
 */
export function withFakeEmail<T extends { notifyOrderChange: (outcome: never, deps?: never) => Promise<void> }>(actual: T): T {
  const sender = {
    async send(email: { to: string | string[]; subject: string }, options?: { idempotencyKey?: string }) {
      delivered.sent.push({ to: email.to, subject: email.subject, idempotencyKey: options?.idempotencyKey });
      return { ok: true as const, id: `re_test_${delivered.sent.length}` };
    },
  };
  return {
    ...actual,
    notifyOrderChange: (outcome: never) => actual.notifyOrderChange(outcome, { sender, retry: { backoffMs: [0], attemptTimeoutMs: 200 } } as never),
  };
}

export function setTremendousEnv(): void {
  process.env.TREMENDOUS_API_KEY = "test-key";
  process.env.TREMENDOUS_FUNDING_SOURCE_ID = "fs-test";
  process.env.TREMENDOUS_CAMPAIGN_ID = "camp-test";
  process.env.TREMENDOUS_BASE_URL = "https://tremendous.test/api/v2";
  process.env.TREMENDOUS_WEBHOOK_SECRET = "whsec-test";
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  delete process.env.TREMENDOUS_ENABLED;
}

export function clearTremendousEnv(): void {
  for (const key of Object.keys(process.env)) if (key.startsWith("TREMENDOUS_")) delete process.env[key];
}

export type FakeTremendous = (path: string, init: { method: string; body: unknown }) => Response | Promise<Response>;

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Replaces fetch: `handler` answers every Tremendous request (path without the /api/v2 prefix). */
export function stubTremendous(handler: FakeTremendous) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method: string; body?: string }) => {
      const path = new URL(url).pathname.replace(/^\/api\/v2/, "");
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method: init.method, path, body });
      return handler(path, { method: init.method, body });
    }),
  );
  return calls;
}

/** A funding source with plenty of MXN. */
export const richBalance = () => jsonResponse(200, { funding_source: { method: "balance", meta: { available_cents: 5_000_000, currency_code: "MXN" } } });

const userIds: string[] = [];
export function trackUser(id: string): string {
  userIds.push(id);
  return id;
}

/** Orders restrict deleting their user, so remove them (and test events) first. */
export async function cleanupTremendous(): Promise<void> {
  await testDb.tremendousOrder.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { createdByAdminId: { in: userIds } }] } });
  await testDb.tremendousWebhookEvent.deleteMany({ where: { eventId: { startsWith: "evt_test_" } } });
  userIds.splice(0);
}

/**
 * The 100-point station: reused when the rewards seed (#32) created it,
 * otherwise created with exactly the seed's values. Never changes a station.
 */
async function station100() {
  const existing = await testDb.rewardStation.findUnique({ where: { pointsRequired: 100 } });
  if (existing) return existing;
  try {
    return await testDb.rewardStation.create({
      data: { name: "Estacion 1 · 100 MXN", description: "Tarjeta de regalo de 100 MXN", pointsRequired: 100, prizeName: "100 MXN prepaid card", sortOrder: 0 },
    });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    return testDb.rewardStation.findUniqueOrThrow({ where: { pointsRequired: 100 } });
  }
}

export async function claimedStation(userId: string) {
  const station = await station100();
  return testDb.userStation.create({ data: { userId, stationId: station.id, status: "claimed", unlockedAt: new Date(), claimedAt: new Date() } });
}

export async function makeOrder(fields: {
  userId: string;
  adminId: string;
  status: "creating" | "pending_approval" | "approved" | "delivered" | "delivery_failed" | "canceled" | "order_failed" | "flagged";
  userStationId?: string | null;
  tremendousOrderId?: string;
  approvalId?: string | null;
  createdAt?: Date;
  approvedAt?: Date | null;
}) {
  const id = randomUUID();
  return testDb.tremendousOrder.create({
    data: {
      userStationId: fields.userStationId ?? null,
      userId: fields.userId,
      createdByAdminId: fields.adminId,
      status: fields.status,
      tremendousOrderId: fields.tremendousOrderId ?? `ORD_${id}`,
      approvalId: fields.approvalId ?? null,
      externalId: id,
      fundingSourceId: "fs-test",
      campaignId: "camp-test",
      amount: 100,
      recipientEmail: "player@example.com",
      createdAt: fields.createdAt,
      approvedAt: fields.approvedAt ?? null,
    },
  });
}
