import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { formatUserResponse } from "./format";
import {
  createUserFromClerk,
  deleteUserByClerkId,
  findAuthUserByClerkId,
  linkOrCreateUserFromClerk,
  updateUserFromClerk,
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
  // Every model that belongs to a user through `userId`, read from the schema, so a
  // new user-owned table fails this test until deleteUserByClerkId handles it.
  const DELETED_WITH_USER = [
    "UserPreferences", "EmailLog", "Comment", "CommentLike", "CommentReport", "CommentBan",
    "WatchlistItem", "PointTransaction", "UserPoints", "UserStation", "ReferralCode",
    "SocialFollowClaim", "UserPostSubmission",
  ];
  // Removed from the schema on the db-changes branch; not touched here.
  const NOT_DELETED = ["SupportTicket"];

  function userOwnedModels(): string[] {
    const schema = readFileSync(
      fileURLToPath(new URL("../../../db/prisma/schema.prisma", import.meta.url)),
      "utf8",
    );
    return [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)]
      .filter((m) => /^\s+\w+\s+User\??\s+@relation\(fields: \[userId\]/m.test(m[2] ?? ""))
      .map((m) => m[1] ?? "");
  }

  it("handles every user-owned table in the schema", () => {
    expect(userOwnedModels().filter((m) => !NOT_DELETED.includes(m)).sort()).toEqual([...DELETED_WITH_USER].sort());
  });

  it("deletes everything the user owns, keeps the User row as DELETED, and keeps shared records", async () => {
    const data = input();
    const { user } = await createUserFromClerk(data, db);
    const { user: other } = await createUserFromClerk(input(), db);
    const userId = user.id;
    const tag = randomUUID();

    // Rows the user owns, one or more in every user-owned table.
    const own = await db.comment.create({ data: { eventId: tag, userId, content: "mine" } });
    await db.comment.create({ data: { eventId: tag, userId: other.id, parentId: own.id, content: "reply to mine" } });
    const theirs = await db.comment.create({ data: { eventId: tag, userId: other.id, content: "theirs", likesCount: 1, repliesCount: 2 } });
    await db.comment.create({ data: { eventId: tag, userId, parentId: theirs.id, content: "my reply" } });
    await db.comment.create({ data: { eventId: tag, userId: other.id, parentId: theirs.id, content: "their reply" } });
    await db.commentLike.create({ data: { commentId: theirs.id, userId } });
    await db.commentReport.create({ data: { commentId: theirs.id, userId, reason: "spam" } });
    await db.commentBan.create({ data: { userId, bannedBy: other.id } });
    await db.emailLog.create({ data: { userId, subject: "s", recipient: user.email } });
    await db.watchlistItem.create({
      data: { userId, eventId: tag, eventName: "e", sportCode: "f", selectionName: "x", initialOdds: 2, startTime: new Date() },
    });
    await db.pointTransaction.create({ data: { userId, points: 10 } });
    await db.userPoints.create({ data: { userId, totalPoints: 10 } });
    const station = await db.rewardStation.create({ data: { name: tag, pointsRequired: Math.random() * 1e9 } });
    const claim = await db.userStation.create({ data: { userId, stationId: station.id, status: "claimed" } });
    await db.referralCode.create({ data: { userId, code: tag } });
    await db.socialFollowClaim.create({ data: { userId, platform: "tiktok" } });
    await db.userPostSubmission.create({ data: { userId } });

    // Records that are kept: shared or financial.
    await db.user.update({ where: { id: other.id }, data: { referredBy: tag } });
    const audit = await db.auditLog.create({ data: { adminId: userId, action: "test" } });
    const segment = await db.segment.create({
      data: { name: tag, audienceType: "filter", audienceConfig: {}, createdById: userId },
    });
    const order = await db.tremendousOrder.create({
      data: {
        userStationId: claim.id, userId, tremendousOrderId: tag, externalId: tag, fundingSourceId: "f",
        campaignId: "c", amount: 100, recipientEmail: user.email, createdByAdminId: other.id,
      },
    });
    const telegram = await db.telegramUser.create({ data: { telegramId: BigInt(Date.now()), userId } });

    try {
      expect(await deleteUserByClerkId(data.clerkId, db)).toEqual({ id: userId, email: user.email });

      // Nothing left in any user-owned table.
      for (const model of DELETED_WITH_USER) {
        const delegate = (db as unknown as Record<string, { count(args: object): Promise<number> }>)[
          model.charAt(0).toLowerCase() + model.slice(1)
        ];
        expect(await delegate!.count({ where: { userId } }), model).toBe(0);
      }
      // The other user's reply under the deleted user's comment went with it.
      expect(await db.comment.count({ where: { eventId: tag, parentId: own.id } })).toBe(0);
      // Counters on the other user's comment were recounted: no like, one reply left.
      expect(await db.comment.findUniqueOrThrow({ where: { id: theirs.id } })).toMatchObject({
        likesCount: 0,
        repliesCount: 1,
      });

      // The User row is kept as DELETED, with its data; the email is freed.
      const row = await db.user.findUniqueOrThrow({ where: { id: userId } });
      expect(row).toMatchObject({
        status: "DELETED",
        originalEmail: user.email,
        email: `deleted+${userId}@deleted.invalid`,
        clerkId: data.clerkId,
        firstName: "Ana",
      });
      expect(row.deletedAt).toBeInstanceOf(Date);

      // Kept records.
      expect(await db.auditLog.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ adminId: userId });
      expect(await db.segment.findUniqueOrThrow({ where: { id: segment.id } })).toMatchObject({ createdById: userId });
      expect(await db.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
        userId,
        userStationId: null,
      });
      expect((await db.user.findUniqueOrThrow({ where: { id: other.id } })).referredBy).toBe(tag);
      expect(await db.telegramUser.findUniqueOrThrow({ where: { id: telegram.id } })).toMatchObject({ userId: null });
    } finally {
      await db.comment.deleteMany({ where: { eventId: tag } });
      await db.auditLog.delete({ where: { id: audit.id } });
      await db.segment.delete({ where: { id: segment.id } });
      await db.tremendousOrder.delete({ where: { id: order.id } });
      await db.telegramUser.delete({ where: { id: telegram.id } });
      await db.userStation.deleteMany({ where: { stationId: station.id } });
      await db.rewardStation.delete({ where: { id: station.id } });
    }
  });

  it("frees the email: the same address can sign up again as a new user", async () => {
    const data = input();
    const { user: old } = await createUserFromClerk(data, db);
    await deleteUserByClerkId(data.clerkId, db);

    const { user, created } = await linkOrCreateUserFromClerk(input({ email: old.email }), db);
    expect(created).toBe(true);
    expect(user.id).not.toBe(old.id);
    expect(user.email).toBe(old.email);
  });

  it("is a no-op the second time (Clerk resends user.deleted)", async () => {
    const data = input();
    await createUserFromClerk(data, db);
    await deleteUserByClerkId(data.clerkId, db);
    const first = await db.user.findUniqueOrThrow({ where: { clerkId: data.clerkId } });

    expect(await deleteUserByClerkId(data.clerkId, db)).toBeNull();
    expect(await db.user.findUniqueOrThrow({ where: { clerkId: data.clerkId } })).toEqual(first);
  });

  it("ignores Clerk updates to a deleted user", async () => {
    const data = input();
    await createUserFromClerk(data, db);
    await deleteUserByClerkId(data.clerkId, db);

    expect(
      await updateUserFromClerk({ clerkId: data.clerkId, firstName: "Back", lastName: "", imageUrl: "" }, db),
    ).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { clerkId: data.clerkId } })).firstName).toBe("Ana");
  });

  it("does not bring a deleted user back through linkOrCreateUserFromClerk", async () => {
    const data = input();
    await createUserFromClerk(data, db);
    await deleteUserByClerkId(data.clerkId, db);

    const { user, created } = await linkOrCreateUserFromClerk(data, db);
    expect(created).toBe(false);
    expect(user.status).toBe("DELETED");
  });

  it("returns null for an unknown user", async () => {
    expect(await deleteUserByClerkId("user_missing", db)).toBeNull();
  });
});

describe("linkOrCreateUserFromClerk", () => {
  it("creates the user when no row has that email", async () => {
    const { created, user } = await linkOrCreateUserFromClerk(input(), db);
    expect(created).toBe(true);
    expect(user.subscription?.type).toBe("free");
  });

  it("links an existing row with the same email to the new Clerk id", async () => {
    const old = input();
    const { user: existing } = await createUserFromClerk(old, db);
    const fresh = input({ email: existing.email, firstName: "Nuevo" });

    const { user, created } = await linkOrCreateUserFromClerk(fresh, db);
    expect(created).toBe(false);
    expect(user.id).toBe(existing.id);
    expect(user.clerkId).toBe(fresh.clerkId);
    expect(user.firstName).toBe("Nuevo");
  });

  it("concurrent calls for the same new user (webhook + /me) create one row and all succeed", async () => {
    const data = input();
    const results = await Promise.all(Array.from({ length: 5 }, () => linkOrCreateUserFromClerk(data, db)));

    expect(new Set(results.map((r) => r.user.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await db.user.count({ where: { clerkId: data.clerkId } })).toBe(1);
  });

  it("returns the existing row unchanged when the Clerk id is already known", async () => {
    const first = input();
    const { user: existing } = await createUserFromClerk(first, db);

    const { user, created } = await linkOrCreateUserFromClerk({ ...first, firstName: "Otro" }, db);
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
        "onboardingCompleted", "subscription", "timeToSpendMinutes", "timeZone", "updatedAt",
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
