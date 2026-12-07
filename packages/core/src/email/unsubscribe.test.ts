import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailConfigError } from "./config";
import { generateUnsubscribeToken, unsubscribeWithToken, verifyUnsubscribeToken } from "./unsubscribe";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];

// Computed with laneta-server's algorithm (services/email/emailTemplates.js):
// crypto.createHmac('sha256', SECRET).update(String(userId)).digest('hex')
const OLD_SECRET = "laneta-old-server-secret";
const OLD_USER_ID = "3f2b8c1e-6d4a-4f7e-9a51-0c2d7e8b9f10";
const OLD_TOKEN = "469e53b1a89016ade1cd56b7d2ed5daed1bacaee76bb2a471b276904beffed3f";

async function newUser(options: { preferences?: boolean; id?: string } = {}) {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  return db.user.create({
    data: {
      ...(options.id && { id: options.id }),
      clerkId,
      email: `${clerkId}@example.com`,
      ...(options.preferences !== false && {
        preferences: {
          create: {
            alerts: true,
            sportsAlerts: true,
            oddsAlerts: true,
            weeklyDigest: true,
            promotions: true,
            language: "english",
            amountToBet: 250,
            timeToSpendMinutes: 30,
            existingAccounts: ["caliente"],
          },
        },
      }),
    },
  });
}

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", "test-unsubscribe-secret");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("verifyUnsubscribeToken", () => {
  it("accepts a token made by laneta-server's algorithm with the same secret", () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", OLD_SECRET);
    expect(generateUnsubscribeToken(OLD_USER_ID)).toBe(OLD_TOKEN);
    expect(verifyUnsubscribeToken(OLD_USER_ID, OLD_TOKEN)).toBe(true);
  });

  it("rejects another user's token, another secret's token, and malformed tokens", () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", OLD_SECRET);
    expect(verifyUnsubscribeToken(randomUUID(), OLD_TOKEN)).toBe(false);
    expect(verifyUnsubscribeToken(OLD_USER_ID, OLD_TOKEN.toUpperCase())).toBe(false);
    expect(verifyUnsubscribeToken(OLD_USER_ID, OLD_TOKEN.slice(0, -1))).toBe(false);
    expect(verifyUnsubscribeToken(OLD_USER_ID, "")).toBe(false);
    vi.stubEnv("UNSUBSCRIBE_SECRET", "a-different-secret");
    expect(verifyUnsubscribeToken(OLD_USER_ID, OLD_TOKEN)).toBe(false);
  });

  it("throws instead of accepting anything when UNSUBSCRIBE_SECRET is missing", () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "");
    expect(() => verifyUnsubscribeToken(OLD_USER_ID, OLD_TOKEN)).toThrow(EmailConfigError);
  });
});

describe("unsubscribeWithToken", () => {
  it("turns off the four email preferences and leaves the others alone", async () => {
    const user = await newUser();
    const result = await unsubscribeWithToken(user.id, generateUnsubscribeToken(user.id), db);
    expect(result).toEqual({ status: "unsubscribed" });

    const prefs = await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } });
    expect(prefs).toMatchObject({
      alerts: false,
      sportsAlerts: false,
      weeklyDigest: false,
      promotions: false,
      oddsAlerts: true,
      language: "english",
      amountToBet: 250,
      timeToSpendMinutes: 30,
      existingAccounts: ["caliente"],
    });
  });

  it("works with a link from an email laneta-server sent", async () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", OLD_SECRET);
    const user = await newUser({ id: OLD_USER_ID });
    expect(await unsubscribeWithToken(OLD_USER_ID, OLD_TOKEN, db)).toEqual({ status: "unsubscribed" });
    expect(await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({
      alerts: false,
      promotions: false,
    });
  });

  it("creates the preferences row with the four off when the user has none", async () => {
    const user = await newUser({ preferences: false });
    expect(await unsubscribeWithToken(user.id, generateUnsubscribeToken(user.id), db)).toEqual({ status: "unsubscribed" });
    expect(await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({
      alerts: false,
      sportsAlerts: false,
      weeklyDigest: false,
      promotions: false,
      oddsAlerts: true,
    });
  });

  it("invalid_token for another user's token, without touching anything", async () => {
    const user = await newUser();
    const other = await newUser();
    expect(await unsubscribeWithToken(user.id, generateUnsubscribeToken(other.id), db)).toEqual({ status: "invalid_token" });
    expect(await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({ alerts: true });
  });

  it("not_found for an unknown user and for a soft-deleted one", async () => {
    const missing = randomUUID();
    expect(await unsubscribeWithToken(missing, generateUnsubscribeToken(missing), db)).toEqual({ status: "not_found" });

    const deleted = await newUser();
    await db.user.update({ where: { id: deleted.id }, data: { status: "DELETED", deletedAt: new Date() } });
    expect(await unsubscribeWithToken(deleted.id, generateUnsubscribeToken(deleted.id), db)).toEqual({ status: "not_found" });
    expect(await db.userPreferences.findUniqueOrThrow({ where: { userId: deleted.id } })).toMatchObject({ alerts: true });
  });
});
