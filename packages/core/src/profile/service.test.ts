import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createUserFromClerk } from "../users/service";
import { clerkNameUpdate, COMMIT_MARGIN_MS, saveTracking, toggleAlerts, TRANSACTION_TIMEOUT_MS, updateProfile } from "./service";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];

async function newUser() {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const { user } = await createUserFromClerk(
    { clerkId, email: `${clerkId}@example.com`, firstName: "Old", lastName: "Name", imageUrl: "", signupMethod: "email" },
    db,
  );
  return user;
}

afterEach(async () => {
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
});
afterAll(() => db.$disconnect());

describe("clerkNameUpdate", () => {
  it("picks only the name fields", () => {
    expect(clerkNameUpdate({ firstName: "Lu", alerts: true })).toEqual({ firstName: "Lu" });
    expect(clerkNameUpdate({ lastName: "" })).toEqual({ lastName: "" });
    expect(clerkNameUpdate({ alerts: true })).toBeNull();
  });
});

describe("updateProfile", () => {
  it("updates user fields and preferences together, leaving the rest alone", async () => {
    const user = await newUser();
    const updated = await updateProfile(
      user.id,
      {
        firstName: "Lu",
        phoneNumber: "+525512345678",
        timeZone: "America/Tijuana",
        language: "english",
        amountToBet: 300,
        emailPreferences: { weeklyDigest: true },
      },
      {},
      db,
    );

    expect(updated).toMatchObject({
      firstName: "Lu",
      lastName: "Name",
      phoneNumber: "+525512345678",
      timeZone: "America/Tijuana",
      preferences: {
        language: "english",
        amountToBet: 300,
        timeToSpendMinutes: 60,
        weeklyDigest: true,
        sportsAlerts: true,
        alerts: true,
      },
    });
  });

  it("creates the preferences row when it's missing", async () => {
    const user = await newUser();
    await db.userPreferences.delete({ where: { userId: user.id } });

    const updated = await updateProfile(user.id, { timeToSpendMinutes: 30 }, {}, db);
    expect(updated.preferences).toMatchObject({ timeToSpendMinutes: 30, language: "spanish", alerts: true });
  });

  it("creates a missing preferences row without opting the user into promotions", async () => {
    const user = await newUser();
    await db.userPreferences.delete({ where: { userId: user.id } });

    const updated = await updateProfile(user.id, { timeToSpendMinutes: 30 }, {}, db);
    expect(updated.preferences?.promotions).toBe(false);
  });

  it("stores promotions when the same request that creates the row sets it", async () => {
    const user = await newUser();
    await db.userPreferences.delete({ where: { userId: user.id } });

    const updated = await updateProfile(user.id, { emailPreferences: { promotions: true } }, {}, db);
    expect(updated.preferences?.promotions).toBe(true);
  });

  it("leaves promotions alone on an existing row", async () => {
    const user = await newUser();
    await db.userPreferences.update({ where: { userId: user.id }, data: { promotions: true } });

    const updated = await updateProfile(user.id, { timeToSpendMinutes: 30 }, {}, db);
    expect(updated.preferences?.promotions).toBe(true);
  });

  it("only touches the user row when no preferences change", async () => {
    const user = await newUser();
    const before = await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } });

    await updateProfile(user.id, { lastName: "" }, {}, db);
    const after = await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } });
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).lastName).toBe("");
  });
});

describe("updateProfile with beforeCommit", () => {
  it("runs it once, after the writes, and commits", async () => {
    const user = await newUser();
    const seen: (string | null)[] = [];
    const updated = await updateProfile(
      user.id,
      { firstName: "Lu", amountToBet: 250 },
      {
        beforeCommit: async () => {
          // Outside the transaction the change isn't visible yet.
          seen.push((await db.user.findUniqueOrThrow({ where: { id: user.id } })).firstName);
        },
      },
      db,
    );
    expect(seen).toEqual(["Old"]);
    expect(updated).toMatchObject({ firstName: "Lu", preferences: { amountToBet: 250 } });
  });

  it("gives it the time left, less the commit margin", async () => {
    const user = await newUser();
    let remainingMs = -1;
    await updateProfile(user.id, { firstName: "Lu" }, { beforeCommit: async (ctx) => void (remainingMs = ctx.remainingMs) }, db);
    expect(remainingMs).toBeLessThanOrEqual(TRANSACTION_TIMEOUT_MS - COMMIT_MARGIN_MS);
    expect(remainingMs).toBeGreaterThan(TRANSACTION_TIMEOUT_MS - COMMIT_MARGIN_MS - 1000);
  });

  it("takes the time spent waiting for the user's row lock out of remainingMs", async () => {
    const user = await newUser();
    const lockMs = 1500;
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    // Another transaction holds the user's row for lockMs.
    const holder = db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { lastName: "Holder" } });
      locked();
      await new Promise((resolve) => setTimeout(resolve, lockMs));
    });
    await isLocked;

    let remainingMs = -1;
    await updateProfile(user.id, { firstName: "Lu" }, { beforeCommit: async (ctx) => void (remainingMs = ctx.remainingMs) }, db);
    await holder;
    expect(remainingMs).toBeLessThanOrEqual(TRANSACTION_TIMEOUT_MS - COMMIT_MARGIN_MS - lockMs + 100);
  });

  it("saves nothing and rethrows when it throws", async () => {
    const user = await newUser();
    const failure = new Error("clerk down");

    await expect(
      updateProfile(user.id, { firstName: "Lu", amountToBet: 999 }, { beforeCommit: () => Promise.reject(failure) }, db),
    ).rejects.toBe(failure);

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, include: { preferences: true } });
    expect(row.firstName).toBe("Old");
    expect(row.preferences?.amountToBet).not.toBe(999);
  });

  it("doesn't run when a write fails", async () => {
    let calls = 0;
    await expect(
      updateProfile(randomUUID(), { firstName: "Lu" }, { beforeCommit: async () => void calls++ }, db),
    ).rejects.toThrow();
    expect(calls).toBe(0);
  });
});

describe("saveTracking", () => {
  it("fills values stored as empty strings, which count as not set", async () => {
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { clickId: "", network: "", referredBy: "" } });

    expect(await saveTracking(user.id, { clickId: "c1", network: "n1", area: "a1" }, db)).toBe(true);

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({ clickId: "c1", network: "n1", referredBy: "a1" });
  });

  it("keeps an empty string when nothing new is sent for it", async () => {
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { network: "" } });

    await saveTracking(user.id, { clickId: "c1" }, db);

    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).network).toBe("");
  });

  it("sets clickId, network and referredBy when empty", async () => {
    const user = await newUser();
    expect(await saveTracking(user.id, { clickId: "c1", network: "n1", area: "a1" }, db)).toBe(true);

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({ clickId: "c1", network: "n1", referredBy: "a1" });
  });

  it("never overwrites a value that's already set, but fills the empty ones", async () => {
    const user = await newUser();
    await saveTracking(user.id, { clickId: "first" }, db);
    await saveTracking(user.id, { clickId: "second", network: "n2" }, db);

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({ clickId: "first", network: "n2", referredBy: null });
  });

  it("keeps a referral code from sign-up", async () => {
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { referredBy: "REF123" } });
    await saveTracking(user.id, { clickId: "c1", area: "a1" }, db);

    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).referredBy).toBe("REF123");
  });

  it("keeps exactly one of several simultaneous first touches", async () => {
    const user = await newUser();
    const ids = Array.from({ length: 10 }, (_, i) => `click-${i}`);
    await Promise.all(ids.map((clickId) => saveTracking(user.id, { clickId, network: clickId }, db)));

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(ids).toContain(row.clickId);
    expect(row.network).toBe(row.clickId); // both from the same winning request
  });

  it("returns false for a user that doesn't exist", async () => {
    expect(await saveTracking(randomUUID(), { clickId: "c" }, db)).toBe(false);
  });
});

describe("toggleAlerts", () => {
  it("flips alerts each time", async () => {
    const user = await newUser();
    expect(await toggleAlerts(user.id, db)).toBe(false);
    expect(await toggleAlerts(user.id, db)).toBe(true);
    expect((await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).alerts).toBe(true);
  });

  it("creates the preferences row (alerts off) when it's missing", async () => {
    const user = await newUser();
    await db.userPreferences.delete({ where: { userId: user.id } });

    expect(await toggleAlerts(user.id, db)).toBe(false);
    const prefs = await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } });
    expect(prefs).toMatchObject({ alerts: false, promotions: false, language: "spanish", timeToSpendMinutes: 60 });
  });

  it("counts every one of several simultaneous toggles", async () => {
    const user = await newUser();
    const results = await Promise.all(Array.from({ length: 10 }, () => toggleAlerts(user.id, db)));

    // 10 flips from true ends on true, with 5 of each value returned along the way.
    expect(results.filter((a) => a).length).toBe(5);
    expect((await db.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).alerts).toBe(true);
  });
});
