import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { formatUserResponse } from "./format";
import {
  createUserFromClerk,
  deleteUserByClerkId,
  EmailInUseError,
  findAuthUserByClerkId,
  linkOrCreateUserFromClerk,
  updateUserFromClerk,
  UserDeleteBlockedError,
} from "./service";
import type { ClerkUserInput } from "./types";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];

function input(overrides: Partial<ClerkUserInput> = {}): ClerkUserInput {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  return {
    clerkId,
    email: `  ${clerkId.toUpperCase()}@Example.com `,
    firstName: "Ana",
    lastName: "López",
    imageUrl: "https://img.example/a.png",
    signupMethod: "google",
    ...overrides,
  };
}

afterEach(async () => {
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("createUserFromClerk", () => {
  it("creates the user with the Free plan, default preferences and a normalized email", async () => {
    const data = input({ referralCode: "REF123" });
    const { user, created } = await createUserFromClerk(data, db);

    expect(created).toBe(true);
    expect(user.email).toBe(`${data.clerkId}@example.com`);
    expect(user.role).toBe("user");
    expect(user.subscription).toEqual({ name: "Free", type: "free" });
    expect(user.preferences).toMatchObject({
      language: "spanish",
      alerts: true,
      sportsAlerts: true,
      weeklyDigest: false,
      promotions: true,
    });

    const row = await db.user.findUniqueOrThrow({ where: { clerkId: data.clerkId } });
    expect(row.signupMethod).toBe("google");
    expect(row.referredBy).toBe("REF123");
    expect(row.lastSignedInAt).toBeInstanceOf(Date);
  });

  it("is idempotent: a second call returns the existing user", async () => {
    const data = input();
    const first = await createUserFromClerk(data, db);
    const second = await createUserFromClerk({ ...data, firstName: "Changed" }, db);

    expect(second.created).toBe(false);
    expect(second.user.id).toBe(first.user.id);
    expect(second.user.firstName).toBe("Ana");
  });
});

describe("updateUserFromClerk", () => {
  it("syncs profile fields, email and last sign-in", async () => {
    const data = input();
    await createUserFromClerk(data, db);
    const signedIn = new Date("2026-11-01T10:00:00Z");

    const updated = await updateUserFromClerk(
      {
        clerkId: data.clerkId,
        email: "NEW@Example.com",
        firstName: "Bea",
        lastName: "",
        imageUrl: "",
        lastSignedInAt: signedIn,
      },
      db,
    );

    expect(updated).toMatchObject({ email: "new@example.com", firstName: "Bea", lastName: "" });
    const row = await db.user.findUniqueOrThrow({ where: { clerkId: data.clerkId } });
    expect(row.lastSignedInAt?.toISOString()).toBe(signedIn.toISOString());
  });

  it("keeps the email when Clerk sends none", async () => {
    const data = input();
    const { user } = await createUserFromClerk(data, db);

    const updated = await updateUserFromClerk(
      { clerkId: data.clerkId, firstName: "X", lastName: "Y", imageUrl: "" },
      db,
    );
    expect(updated?.email).toBe(user.email);
  });

  it("keeps the old email when the new one belongs to another user, and still syncs the rest", async () => {
    const { user: other } = await createUserFromClerk(input(), db);
    const data = input();
    const { user } = await createUserFromClerk(data, db);

    const updated = await updateUserFromClerk(
      { clerkId: data.clerkId, email: other.email.toUpperCase(), firstName: "Bea", lastName: "", imageUrl: "" },
      db,
    );
    expect(updated).toMatchObject({ email: user.email, firstName: "Bea" });
  });

  it("returns null for an unknown user", async () => {
    expect(
      await updateUserFromClerk({ clerkId: "user_missing", firstName: "", lastName: "", imageUrl: "" }, db),
    ).toBeNull();
  });
});

describe("deleteUserByClerkId", () => {
  it("deletes the user and their preferences", async () => {
    const data = input();
    const { user } = await createUserFromClerk(data, db);

    expect(await deleteUserByClerkId(data.clerkId, db)).toEqual({ id: user.id, email: user.email });
    expect(await findAuthUserByClerkId(data.clerkId, db)).toBeNull();
    expect(await db.userPreferences.count({ where: { userId: user.id } })).toBe(0);
  });

  it("returns null for an unknown user", async () => {
    expect(await deleteUserByClerkId("user_missing", db)).toBeNull();
  });

  it("throws UserDeleteBlockedError and keeps the user when other rows still reference it", async () => {
    const data = input();
    const { user } = await createUserFromClerk(data, db);
    const segment = await db.segment.create({
      data: { name: `seg_${randomUUID()}`, audienceType: "filter", audienceConfig: {}, createdById: user.id },
    });
    try {
      await expect(deleteUserByClerkId(data.clerkId, db)).rejects.toBeInstanceOf(UserDeleteBlockedError);
      expect(await findAuthUserByClerkId(data.clerkId, db)).not.toBeNull();
    } finally {
      await db.segment.delete({ where: { id: segment.id } });
    }
  });
});

describe("linkOrCreateUserFromClerk", () => {
  // Stand-ins for the Clerk lookup that apps/api passes in.
  const oldAccountGone = { clerkUserExists: async () => false };
  const oldAccountAlive = { clerkUserExists: async () => true };

  it("creates the user when no row has that email", async () => {
    const { created, user } = await linkOrCreateUserFromClerk(input(), oldAccountGone, db);
    expect(created).toBe(true);
    expect(user.subscription?.type).toBe("free");
  });

  it("links a row with the same email to the new Clerk id when the row's Clerk account is gone", async () => {
    const old = input();
    const { user: existing } = await createUserFromClerk(old, db);
    const fresh = input({ email: existing.email, firstName: "Nuevo" });
    const checked: string[] = [];

    const { user, created } = await linkOrCreateUserFromClerk(
      fresh,
      { clerkUserExists: async (id) => (checked.push(id), false) },
      db,
    );
    expect(checked).toEqual([old.clerkId]);
    expect(created).toBe(false);
    expect(user.id).toBe(existing.id);
    expect(user.clerkId).toBe(fresh.clerkId);
    expect(user.firstName).toBe("Nuevo");
  });

  it("resets onboarding when it links a row to a new Clerk account", async () => {
    const old = input();
    const { user: existing } = await createUserFromClerk(old, db);
    await db.user.update({
      where: { id: existing.id },
      data: {
        onboardingCompleted: true,
        onboardingCompletedAt: new Date(),
        phoneNumber: "+525512345678",
        timeZone: "America/Tijuana",
      },
    });

    await linkOrCreateUserFromClerk(input({ email: existing.email }), oldAccountGone, db);
    expect(await db.user.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({
      onboardingCompleted: false,
      onboardingCompletedAt: null,
      phoneNumber: null,
      timeZone: "America/Mexico_City",
    });
  });

  it("never links a DELETED row with the same email: creates a new user and leaves the deleted row as it was", async () => {
    const old = input();
    const { user: existing } = await createUserFromClerk(old, db);
    await db.user.update({ where: { id: existing.id }, data: { status: "DELETED", deletedAt: new Date() } });
    const fresh = input({ email: existing.email });

    const { user, created } = await linkOrCreateUserFromClerk(fresh, oldAccountGone, db);
    expect(created).toBe(true);
    expect(user.id).not.toBe(existing.id);
    expect(user).toMatchObject({ clerkId: fresh.clerkId, email: existing.email, status: "ACTIVE" });
    expect(await db.user.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({
      clerkId: old.clerkId,
      status: "DELETED",
    });
  });

  it("refuses to link when the row's Clerk account still exists (stale email), and changes nothing", async () => {
    const owner = input();
    const { user: existing } = await createUserFromClerk(owner, db);
    const other = input({ email: existing.email });

    await expect(linkOrCreateUserFromClerk(other, oldAccountAlive, db)).rejects.toBeInstanceOf(EmailInUseError);
    expect(await db.user.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({
      clerkId: owner.clerkId,
      firstName: "Ana",
    });
    expect(await db.user.count({ where: { clerkId: other.clerkId } })).toBe(0);
  });

  it.each(["admin", "superadmin"] as const)("never links a %s row, even when its Clerk account is gone", async (role) => {
    const staff = input();
    const { user: existing } = await createUserFromClerk(staff, db);
    await db.user.update({ where: { id: existing.id }, data: { role } });
    const other = input({ email: existing.email });
    const checked: string[] = [];

    await expect(
      linkOrCreateUserFromClerk(other, { clerkUserExists: async (id) => (checked.push(id), false) }, db),
    ).rejects.toBeInstanceOf(EmailInUseError);
    expect(await db.user.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({ clerkId: staff.clerkId, role });
    expect(await db.user.count({ where: { clerkId: other.clerkId } })).toBe(0);
    expect(checked).toEqual([]); // refused before asking Clerk
  });

  it("concurrent calls for the same new user (webhook + /me) create one row and all succeed", async () => {
    const data = input();
    const results = await Promise.all(Array.from({ length: 5 }, () => linkOrCreateUserFromClerk(data, oldAccountGone, db)));

    expect(new Set(results.map((r) => r.user.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await db.user.count({ where: { clerkId: data.clerkId } })).toBe(1);
  });

  it("returns the existing row unchanged when the Clerk id is already known", async () => {
    const first = input();
    const { user: existing } = await createUserFromClerk(first, db);

    const { user, created } = await linkOrCreateUserFromClerk({ ...first, firstName: "Otro" }, oldAccountAlive, db);
    expect(created).toBe(false);
    expect(user.id).toBe(existing.id);
    expect(user.firstName).toBe("Ana");
  });
});

describe("formatUserResponse", () => {
  it("returns the laneta-server /me shape", async () => {
    const { user } = await createUserFromClerk(input(), db);
    const res = formatUserResponse(user);

    expect(Object.keys(res).sort()).toEqual(
      [
        "alerts", "amountToBet", "clerkId", "clickId", "createdAt", "email", "emailPreferences",
        "existingAccounts", "firstName", "id", "imageUrl", "language", "lastName", "network",
        "onboardingCompleted", "phoneNumber", "subscription", "timeToSpendMinutes", "timeZone", "updatedAt",
      ].sort(),
    );
    expect(res).toMatchObject({
      language: "spanish",
      amountToBet: 0,
      timeToSpendMinutes: 60,
      emailPreferences: { sportsAlerts: true, weeklyDigest: false, promotions: true },
      clickId: null,
      network: null,
    });
  });
});
