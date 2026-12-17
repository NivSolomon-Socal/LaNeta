import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { DEFAULT_AMOUNT_TO_BET } from "./defaults";
import { formatUserResponse } from "./format";
import {
  createUserFromClerk,
  deleteUserByClerkId,
  EmailInUseError,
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
      amountToBet: DEFAULT_AMOUNT_TO_BET,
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
  // Every column that references User.id, and what a soft delete does with it.
  // The guard test below fails when a new one appears, so its data can't be left behind.
  const DELETED = [
    "CommentBan.userId",
    "CommentLike.userId",
    "CommentReport.userId",
    "EmailLog.userId",
    "PointTransaction.userId",
    "ReferralCode.userId",
    "SocialFollowClaim.userId",
    "UserPoints.userId",
    "UserPostSubmission.userId",
    "UserPreferences.userId",
    "UserStation.userId",
    "WatchlistItem.userId",
  ];
  const UNLINKED = ["TelegramUser.userId"];
  const MARKED_REMOVED = ["Comment.userId"];
  const KEPT = [
    "AuditLog.adminId",
    "Campaign.createdById",
    "Segment.createdById",
    "TremendousOrder.approvedByAdminId",
    "TremendousOrder.createdByAdminId",
    "TremendousOrder.userId",
  ];

  it("every column that references User is deleted, unlinked, marked removed or kept on purpose", async () => {
    const rows = await db.$queryRaw<{ ref: string }[]>`
      SELECT src.relname || '.' || a.attname AS ref
      FROM pg_constraint c
      JOIN pg_class src ON src.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = src.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
      WHERE c.contype = 'f' AND c.confrelid = '"User"'::regclass AND n.nspname = 'public'`;
    expect(rows.map((r) => r.ref).sort()).toEqual([...DELETED, ...UNLINKED, ...MARKED_REMOVED, ...KEPT].sort());
  });

  // phoneNumber is added by the onboarding PR: once both are on main, set and check it here too.
  it("keeps the row with its core details as DELETED and resets onboarding", async () => {
    const data = input();
    const { user } = await createUserFromClerk(data, db);
    const completedAt = new Date("2026-11-01T10:00:00Z");
    await db.user.update({
      where: { id: user.id },
      data: {
        onboardingCompleted: true,
        onboardingCompletedAt: completedAt,
        timeZone: "America/Tijuana",
        clickId: "clk_1",
        network: "meta",
      },
    });

    expect(await deleteUserByClerkId(data.clerkId, db)).toEqual({
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      createdAt: user.createdAt,
    });

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({
      clerkId: data.clerkId,
      email: user.email,
      firstName: "Ana",
      lastName: "López",
      imageUrl: "https://img.example/a.png",
      timeZone: "America/Tijuana",
      clickId: "clk_1",
      network: "meta",
      status: "DELETED",
      onboardingCompleted: false,
      onboardingCompletedAt: completedAt, // history: when they had completed it
    });
    expect(row.deletedAt).toBeInstanceOf(Date);
  });

  it("deletes every row the user owns in other tables, marks their comments removed, unlinks Telegram, keeps payout and admin records", async () => {
    const data = input();
    const { user } = await createUserFromClerk(data, db);
    const { user: other } = await createUserFromClerk(input(), db);
    const userId = user.id;
    const suffix = randomUUID();
    const eventId = `evt_${suffix}`;

    // Comments: the user likes, replies to and reports another user's comment;
    // another user replies to, likes and reports the user's own comment.
    const othersComment = await db.comment.create({
      data: { eventId, userId: other.id, content: "other", likesCount: 1, repliesCount: 1 },
    });
    await db.commentLike.create({ data: { commentId: othersComment.id, userId } });
    await db.comment.create({ data: { eventId, userId, parentId: othersComment.id, content: "my reply" } });
    await db.commentReport.create({ data: { commentId: othersComment.id, userId, reason: "spam" } });
    const ownComment = await db.comment.create({ data: { eventId, userId, content: "mine", likesCount: 1, repliesCount: 1 } });
    const othersReply = await db.comment.create({
      data: { eventId, userId: other.id, parentId: ownComment.id, content: "reply to you" },
    });
    await db.commentLike.create({ data: { commentId: ownComment.id, userId: other.id } });
    await db.commentReport.create({ data: { commentId: ownComment.id, userId: other.id, reason: "spam" } });
    await db.commentBan.create({ data: { userId, bannedBy: other.id } });

    await db.emailLog.create({ data: { userId, subject: "Hola" } });
    await db.watchlistItem.create({
      data: { userId, eventId, eventName: "A vs B", sportCode: "soccer", selectionName: "A", initialOdds: 2, startTime: new Date() },
    });
    await db.pointTransaction.create({ data: { userId, points: 10 } });
    await db.userPoints.create({ data: { userId, totalPoints: 10 } });
    const station = await db.rewardStation.create({
      data: { name: `st_${suffix}`, pointsRequired: Math.floor(Math.random() * 1e9) + 0.5 },
    });
    const claim = await db.userStation.create({ data: { userId, stationId: station.id } });
    await db.referralCode.create({ data: { userId, code: `ref_${suffix}` } });
    await db.socialFollowClaim.create({ data: { userId, platform: "instagram" } });
    await db.userPostSubmission.create({ data: { userId, instagramUrl: "https://instagram.com/p/1" } });
    const telegram = await db.telegramUser.create({
      data: { telegramId: BigInt(Math.floor(Math.random() * 1e15)), userId },
    });

    // Kept on purpose.
    const order = await db.tremendousOrder.create({
      data: {
        userStationId: claim.id,
        userId,
        tremendousOrderId: `to_${suffix}`,
        externalId: `ext_${suffix}`,
        fundingSourceId: "fs",
        campaignId: "cmp",
        amount: 100,
        recipientEmail: user.email,
        createdByAdminId: other.id,
      },
    });
    const segment = await db.segment.create({
      data: { name: `seg_${suffix}`, audienceType: "filter", audienceConfig: {}, createdById: userId },
    });
    const campaign = await db.campaign.create({
      data: { name: `cmp_${suffix}`, subject: "s", html: "<p/>", audienceType: "filter", audienceConfig: {}, createdById: userId },
    });
    const audit = await db.auditLog.create({ data: { action: "test", adminId: userId } });

    try {
      expect(await deleteUserByClerkId(data.clerkId, db)).not.toBeNull();

      const where = { userId };
      expect({
        commentLikes: await db.commentLike.count({ where }),
        commentReports: await db.commentReport.count({ where }),
        commentBans: await db.commentBan.count({ where }),
        emailLogs: await db.emailLog.count({ where }),
        watchlist: await db.watchlistItem.count({ where }),
        pointTransactions: await db.pointTransaction.count({ where }),
        userPoints: await db.userPoints.count({ where }),
        stationClaims: await db.userStation.count({ where }),
        referralCodes: await db.referralCode.count({ where }),
        followClaims: await db.socialFollowClaim.count({ where }),
        postSubmissions: await db.userPostSubmission.count({ where }),
        preferences: await db.userPreferences.count({ where }),
      }).toEqual({
        commentLikes: 0,
        commentReports: 0,
        commentBans: 0,
        emailLogs: 0,
        watchlist: 0,
        pointTransactions: 0,
        userPoints: 0,
        stationClaims: 0,
        referralCodes: 0,
        followClaims: 0,
        postSubmissions: 0,
        preferences: 0,
      });

      // The user's comments stay, marked removed; what other users wrote under them stays.
      expect(await db.comment.findMany({ where, select: { status: true } })).toEqual([
        { status: "removed" },
        { status: "removed" },
      ]);
      expect(await db.comment.findUniqueOrThrow({ where: { id: othersReply.id } })).toMatchObject({ status: "active" });
      expect(await db.comment.findUniqueOrThrow({ where: { id: ownComment.id } })).toMatchObject({
        content: "mine",
        likesCount: 1,
        repliesCount: 1,
      });
      expect(await db.commentLike.count({ where: { commentId: ownComment.id } })).toBe(1);
      expect(await db.commentReport.count({ where: { commentId: ownComment.id } })).toBe(1);
      // The other user's comment survives, with counters recounted.
      expect(await db.comment.findUniqueOrThrow({ where: { id: othersComment.id } })).toMatchObject({
        likesCount: 0,
        repliesCount: 0,
      });
      expect((await db.telegramUser.findUniqueOrThrow({ where: { id: telegram.id } })).userId).toBeNull();

      expect(await db.tremendousOrder.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
        userId,
        userStationId: null,
      });
      expect(await db.segment.count({ where: { id: segment.id } })).toBe(1);
      expect(await db.campaign.count({ where: { id: campaign.id } })).toBe(1);
      expect((await db.auditLog.findUniqueOrThrow({ where: { id: audit.id } })).adminId).toBe(userId);
      expect(await db.user.count({ where: { id: other.id, status: "ACTIVE" } })).toBe(1);
    } finally {
      await db.tremendousOrder.delete({ where: { id: order.id } });
      await db.segment.delete({ where: { id: segment.id } });
      await db.campaign.delete({ where: { id: campaign.id } });
      await db.auditLog.delete({ where: { id: audit.id } });
      await db.telegramUser.delete({ where: { id: telegram.id } });
      await db.comment.deleteMany({ where: { eventId } });
      await db.rewardStation.delete({ where: { id: station.id } });
    }
  });

  it("is safe to repeat: a second delete returns null and changes nothing", async () => {
    const data = input();
    const { user } = await createUserFromClerk(data, db);
    await deleteUserByClerkId(data.clerkId, db);
    const first = await db.user.findUniqueOrThrow({ where: { id: user.id } });

    expect(await deleteUserByClerkId(data.clerkId, db)).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).deletedAt).toEqual(first.deletedAt);
  });

  it("simultaneous deliveries delete once", async () => {
    const data = input();
    await createUserFromClerk(data, db);
    const results = await Promise.all(Array.from({ length: 5 }, () => deleteUserByClerkId(data.clerkId, db)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("returns null for an unknown user", async () => {
    expect(await deleteUserByClerkId("user_missing", db)).toBeNull();
  });

  it("user.updated doesn't change a deleted user", async () => {
    const data = input();
    await createUserFromClerk(data, db);
    await deleteUserByClerkId(data.clerkId, db);

    expect(await updateUserFromClerk({ clerkId: data.clerkId, firstName: "Bea", lastName: "", imageUrl: "" }, db)).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { clerkId: data.clerkId } })).firstName).toBe("Ana");
  });

  it("the same email can sign up again and gets a new ACTIVE row", async () => {
    const old = input();
    const { user: deleted } = await createUserFromClerk(old, db);
    await deleteUserByClerkId(old.clerkId, db);

    const { user, created } = await linkOrCreateUserFromClerk(
      input({ email: deleted.email }),
      { clerkUserExists: async () => false },
      db,
    );
    expect(created).toBe(true);
    expect(user).toMatchObject({ email: deleted.email, status: "ACTIVE" });
    expect(user.id).not.toBe(deleted.id);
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
      amountToBet: DEFAULT_AMOUNT_TO_BET,
      timeToSpendMinutes: 60,
      emailPreferences: { sportsAlerts: true, weeklyDigest: false, promotions: true },
      clickId: null,
      network: null,
    });
  });

  it("falls back to the default amount to bet when the user has no preferences row", async () => {
    const { user } = await createUserFromClerk(input(), db);
    expect(formatUserResponse({ ...user, preferences: null }).amountToBet).toBe(DEFAULT_AMOUNT_TO_BET);
  });
});

describe("UserPreferences.amountToBet database default", () => {
  it("matches DEFAULT_AMOUNT_TO_BET (schema.prisma and the migrations stay in sync with core)", async () => {
    const { user } = await createUserFromClerk(input(), db);
    await db.userPreferences.delete({ where: { userId: user.id } });
    const row = await db.userPreferences.create({ data: { userId: user.id } });
    expect(row.amountToBet).toBe(DEFAULT_AMOUNT_TO_BET);
  });
});
