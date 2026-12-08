import { createHmac, randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailConfigError } from "./config";
import { generateUnsubscribeToken, verifyUnsubscribeToken } from "./unsubscribe";
import { unsubscribeUser } from "./unsubscribe-user";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];

async function newUser(options: { preferences?: boolean; status?: "ACTIVE" | "DELETED" } = {}) {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  return db.user.create({
    data: {
      clerkId,
      email: `${clerkId}@example.com`,
      status: options.status ?? "ACTIVE",
      ...(options.preferences === false ? {} : { preferences: { create: { weeklyDigest: true } } }),
    },
  });
}

function preferencesOf(userId: string) {
  return db.userPreferences.findUnique({
    where: { userId },
    select: { alerts: true, sportsAlerts: true, oddsAlerts: true, weeklyDigest: true, promotions: true },
  });
}

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", "test-unsubscribe-secret");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("unsubscribe token", () => {
  it("is laneta-server's token: hex HMAC-SHA256 of the user id", () => {
    // laneta-server: crypto.createHmac('sha256', secret).update(userId).digest('hex')
    const expected = createHmac("sha256", "test-unsubscribe-secret").update("abc").digest("hex");
    expect(generateUnsubscribeToken("abc")).toBe(expected);
  });

  it("accepts the right token and rejects a wrong, short or other user's token", () => {
    const token = generateUnsubscribeToken("user-1");
    expect(verifyUnsubscribeToken("user-1", token)).toBe(true);
    expect(verifyUnsubscribeToken("user-2", token)).toBe(false);
    expect(verifyUnsubscribeToken("user-1", token.slice(0, -1))).toBe(false);
    expect(verifyUnsubscribeToken("user-1", `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`)).toBe(false);
    expect(verifyUnsubscribeToken("user-1", "")).toBe(false);
  });

  it("rejects a token made with another secret", () => {
    const token = generateUnsubscribeToken("user-1");
    vi.stubEnv("UNSUBSCRIBE_SECRET", "another-secret");
    expect(verifyUnsubscribeToken("user-1", token)).toBe(false);
  });
});

describe("unsubscribeUser", () => {
  it("turns off alerts, sports alerts, weekly digest and promotions; leaves odds alerts", async () => {
    const user = await newUser();

    const result = await unsubscribeUser(user.id, generateUnsubscribeToken(user.id), { db });

    expect(result).toEqual({ status: "unsubscribed", userId: user.id });
    expect(await preferencesOf(user.id)).toEqual({
      alerts: false,
      sportsAlerts: false,
      oddsAlerts: true,
      weeklyDigest: false,
      promotions: false,
    });
  });

  it("is safe to repeat", async () => {
    const user = await newUser();
    const token = generateUnsubscribeToken(user.id);

    await unsubscribeUser(user.id, token, { db });
    expect(await unsubscribeUser(user.id, token, { db })).toEqual({ status: "unsubscribed", userId: user.id });
  });

  it("creates the preferences row, already unsubscribed, when the user has none", async () => {
    const user = await newUser({ preferences: false });

    expect((await unsubscribeUser(user.id, generateUnsubscribeToken(user.id), { db })).status).toBe("unsubscribed");
    expect(await preferencesOf(user.id)).toMatchObject({ alerts: false, sportsAlerts: false, weeklyDigest: false, promotions: false });
  });

  it("invalid_token: changes nothing", async () => {
    const user = await newUser();
    const other = await newUser();

    expect(await unsubscribeUser(user.id, generateUnsubscribeToken(other.id), { db })).toEqual({ status: "invalid_token" });
    expect(await preferencesOf(user.id)).toMatchObject({ alerts: true, promotions: true, weeklyDigest: true });
  });

  it("not_found for an unknown user with a valid token", async () => {
    const uid = randomUUID();
    expect(await unsubscribeUser(uid, generateUnsubscribeToken(uid), { db })).toEqual({ status: "not_found" });
  });

  it("not_found for a soft-deleted user", async () => {
    const user = await newUser({ status: "DELETED", preferences: false });

    expect(await unsubscribeUser(user.id, generateUnsubscribeToken(user.id), { db })).toEqual({ status: "not_found" });
    expect(await preferencesOf(user.id)).toBeNull();
  });

  it("throws EmailConfigError when UNSUBSCRIBE_SECRET is not set", async () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "");
    await expect(unsubscribeUser("user-1", "token", { db })).rejects.toBeInstanceOf(EmailConfigError);
  });
});
