import { randomUUID } from "node:crypto";
import { createPrismaClient, type Role } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  canDemoteSuperadmin,
  changeUserRole,
  checkUserDelete,
  DETAIL_REFERRED_LIMIT,
  getUserDetail,
  listUsers,
  overrideUserPreferences,
  pickPreferenceOverrides,
  searchUsers,
  setUserBan,
  softDeleteUser,
  usersCsv,
} from "./users";
import type { AdminActor } from "./audit";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];

// Every user of one test shares a token in its email, so list and search
// assertions ignore users other test files create in the same database.
async function makeUser(
  token: string,
  data: { role?: Role; firstName?: string; isBanned?: boolean; referredBy?: string; createdAt?: Date; onboardingCompleted?: boolean } = {},
) {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  return db.user.create({
    data: {
      clerkId,
      email: `${token}-${clerkId}@example.com`,
      firstName: data.firstName ?? "",
      role: data.role ?? "user",
      isBanned: data.isBanned ?? false,
      referredBy: data.referredBy ?? null,
      onboardingCompleted: data.onboardingCompleted ?? false,
      ...(data.createdAt && { createdAt: data.createdAt }),
      preferences: { create: {} },
    },
  });
}
const token = () => `adm${randomUUID().slice(0, 8)}`;
const q = (query: string) => new URLSearchParams(query);
const actorFor = (adminId: string | null): AdminActor => ({ adminId, ipAddress: "203.0.113.7" });
const auditRows = (targetId: string) => db.auditLog.findMany({ where: { targetId }, orderBy: { createdAt: "asc" } });

afterEach(async () => {
  const ids = clerkIds.splice(0);
  const users = await db.user.findMany({ where: { clerkId: { in: ids } }, select: { id: true } });
  await db.auditLog.deleteMany({ where: { targetId: { in: users.map((u) => u.id) } } });
  await db.user.deleteMany({ where: { clerkId: { in: ids } } });
});
afterAll(() => db.$disconnect());

describe("listUsers", () => {
  it("searches, filters and sorts, and never lists deleted users", async () => {
    const t = token();
    const ana = await makeUser(t, { firstName: "Ana", onboardingCompleted: true });
    const beto = await makeUser(t, { firstName: "Beto", role: "admin", isBanned: true });
    const gone = await makeUser(t, { firstName: "Gone" });
    await db.user.update({ where: { id: gone.id }, data: { status: "DELETED" } });

    const all = await listUsers(q(`search=${t}&sortBy=firstName&sortDir=asc`), db);
    expect(all.users.map((u) => u.firstName)).toEqual(["Ana", "Beto"]);
    expect(all).toMatchObject({ total: 2, page: 1, limit: 20, totalPages: 1 });
    // The admin app's users list shows each user's avatar.
    expect(all.users[0]).toHaveProperty("imageUrl");

    expect((await listUsers(q(`search=${t}&role=admin,bogus`), db)).users.map((u) => u.id)).toEqual([beto.id]);
    expect((await listUsers(q(`search=${t}&isBanned=no`), db)).users.map((u) => u.id)).toEqual([ana.id]);
    expect((await listUsers(q(`search=${t}&onboardingCompleted=1`), db)).users.map((u) => u.id)).toEqual([ana.id]);
    expect((await listUsers(q(`search=${t}&subscription=free`), db)).total).toBe(0);
    expect((await listUsers(q(`search=${t}&subscription=none`), db)).total).toBe(2);
  });

  it("filters by referrer and dates; ignores invalid values", async () => {
    const t = token();
    const old = await makeUser(t, { referredBy: "ABCD1234", createdAt: new Date("2025-01-15T00:00:00Z") });
    const recent = await makeUser(t);

    expect((await listUsers(q(`search=${t}&hasReferrer=true`), db)).users.map((u) => u.id)).toEqual([old.id]);
    expect((await listUsers(q(`search=${t}&to=2025-06-01`), db)).users.map((u) => u.id)).toEqual([old.id]);
    expect((await listUsers(q(`search=${t}&days=7`), db)).users.map((u) => u.id)).toEqual([recent.id]);
    expect((await listUsers(q(`search=${t}&from=not-a-date&sortBy=bogus&hasReferrer=maybe`), db)).total).toBe(2);
  });

  it("clamps paging and exports the page as CSV", async () => {
    const t = token();
    await makeUser(t, { firstName: 'Quote "Q", Comma' });
    const page = await listUsers(q(`search=${t}&page=-3&limit=1000`), db);
    expect(page).toMatchObject({ page: 1, limit: 100 });

    const [header, row] = usersCsv(page.users).split("\n");
    expect(header).toBe(
      "id,email,firstName,lastName,role,signupMethod,isBanned,onboardingCompleted,subscription,timeZone,clickId,network,referredBy,lastSignedInAt,createdAt",
    );
    expect(row).toContain('"Quote ""Q"", Comma"');
    expect(row).toContain(",none,");
  });
});

describe("getUserDetail", () => {
  it("returns the user with referrer, referred users and numeric points", async () => {
    const t = token();
    const referrer = await makeUser(t, { firstName: "Ref" });
    const code = `C${randomUUID().slice(0, 7).toUpperCase()}`;
    await db.referralCode.create({ data: { userId: referrer.id, code } });
    await db.userPoints.create({ data: { userId: referrer.id, totalPoints: "12.5" } });
    const invitee = await makeUser(t, { referredBy: code });
    const deletedInvitee = await makeUser(t, { referredBy: code });
    await db.user.update({ where: { id: deletedInvitee.id }, data: { status: "DELETED" } });

    const detail = await getUserDetail(referrer.id, db);
    expect(detail).toMatchObject({ id: referrer.id, segment: "active", userPoints: { totalPoints: 12.5 }, referralCode: { code } });
    expect(detail!.referredUsers.map((u) => u.id)).toEqual([invitee.id]);

    const inviteeDetail = await getUserDetail(invitee.id, db);
    expect(inviteeDetail!.referredByUser).toMatchObject({ id: referrer.id });
  });

  it(`returns at most ${DETAIL_REFERRED_LIMIT} referred users, newest first`, async () => {
    const t = token();
    const referrer = await makeUser(t);
    const code = `C${randomUUID().slice(0, 7).toUpperCase()}`;
    await db.referralCode.create({ data: { userId: referrer.id, code } });
    const start = Date.now() - 1_000_000;
    const invitees = Array.from({ length: DETAIL_REFERRED_LIMIT + 1 }, (_, i) => {
      const clerkId = `user_test_${randomUUID()}`;
      clerkIds.push(clerkId);
      return { clerkId, email: `${t}-${clerkId}@example.com`, referredBy: code, createdAt: new Date(start + i * 1000) };
    });
    await db.user.createMany({ data: invitees });

    const detail = await getUserDetail(referrer.id, db);
    const ids = detail!.referredUsers.map((u) => u.email);
    expect(ids).toHaveLength(DETAIL_REFERRED_LIMIT);
    expect(ids[0]).toBe(invitees.at(-1)!.email);
    expect(ids).not.toContain(invitees[0]!.email);
  });

  it("is null for unknown and deleted users", async () => {
    const gone = await makeUser(token());
    await db.user.update({ where: { id: gone.id }, data: { status: "DELETED" } });
    expect(await getUserDetail(gone.id, db)).toBeNull();
    expect(await getUserDetail(randomUUID(), db)).toBeNull();
  });
});

describe("changeUserRole", () => {
  it("changes the role and audits it in the same transaction", async () => {
    const t = token();
    const admin = await makeUser(t, { role: "superadmin" });
    const target = await makeUser(t);

    const result = await changeUserRole(actorFor(admin.id), target.id, "admin", db);

    expect(result).toEqual({ status: "updated", user: { id: target.id, email: target.email, role: "admin" } });
    expect(await auditRows(target.id)).toMatchObject([
      { adminId: admin.id, action: "user.role_change", targetType: "user", details: { newRole: "admin" }, ipAddress: "203.0.113.7" },
    ]);
  });

  it("refuses invalid roles, your own demotion and unknown users, writing nothing", async () => {
    const t = token();
    const admin = await makeUser(t, { role: "superadmin" });
    expect(await changeUserRole(actorFor(admin.id), admin.id, "owner", db)).toEqual({ status: "invalid_role" });
    expect(await changeUserRole(actorFor(admin.id), admin.id, "user", db)).toEqual({ status: "own_role" });
    expect(await changeUserRole(actorFor(admin.id), randomUUID(), "user", db)).toEqual({ status: "not_found" });
    expect(await auditRows(admin.id)).toEqual([]);
  });

  it("demotes a superadmin while another remains; the last one is protected", async () => {
    const t = token();
    const [a, b] = [await makeUser(t, { role: "superadmin" }), await makeUser(t, { role: "superadmin" })];
    expect((await changeUserRole(actorFor(a.id), b.id, "admin", db)).status).toBe("updated");

    expect(canDemoteSuperadmin(1)).toBe(false);
    expect(canDemoteSuperadmin(2)).toBe(true);
  });
});

describe("setUserBan", () => {
  it("bans and unbans a user, audited as user.ban / user.unban", async () => {
    const t = token();
    const admin = await makeUser(t, { role: "admin" });
    const target = await makeUser(t);

    expect(await setUserBan(actorFor(admin.id), target.id, true, db)).toEqual({ status: "updated" });
    expect((await db.user.findUniqueOrThrow({ where: { id: target.id } })).isBanned).toBe(true);
    expect(await setUserBan(actorFor(null), target.id, false, db)).toEqual({ status: "updated" });

    expect((await auditRows(target.id)).map((r) => [r.action, r.adminId])).toEqual([
      ["user.ban", admin.id],
      ["user.unban", null],
    ]);
  });

  it("can't ban yourself or staff, but can unban staff", async () => {
    const t = token();
    const admin = await makeUser(t, { role: "admin" });
    const bannedAdmin = await makeUser(t, { role: "admin", isBanned: true });

    expect(await setUserBan(actorFor(admin.id), admin.id, true, db)).toEqual({ status: "own_account" });
    expect(await setUserBan(actorFor(admin.id), bannedAdmin.id, true, db)).toEqual({ status: "staff" });
    expect(await setUserBan(actorFor(admin.id), bannedAdmin.id, false, db)).toEqual({ status: "updated" });
    expect(await setUserBan(actorFor(admin.id), randomUUID(), true, db)).toEqual({ status: "not_found" });
  });
});

describe("preferences", () => {
  it("keeps only the four boolean switches", () => {
    expect(pickPreferenceOverrides({ alerts: false, promotions: "no", language: "en", weeklyDigest: true })).toEqual({
      alerts: false,
      weeklyDigest: true,
    });
    expect(pickPreferenceOverrides(null)).toEqual({});
  });

  it("overrides, creating a missing preferences row, and audits the change", async () => {
    const t = token();
    const target = await makeUser(t);
    await db.userPreferences.delete({ where: { userId: target.id } });

    const prefs = await overrideUserPreferences(actorFor(null), target.id, { promotions: false }, db);

    expect(prefs).toMatchObject({ promotions: false });
    expect(await auditRows(target.id)).toMatchObject([{ action: "user.preferences_override", details: { promotions: false } }]);
    expect(await overrideUserPreferences(actorFor(null), randomUUID(), { alerts: true }, db)).toBeNull();
  });
});

describe("delete", () => {
  it("checks the target: not yourself, not staff, must be active", async () => {
    const t = token();
    const admin = await makeUser(t, { role: "superadmin" });
    const staff = await makeUser(t, { role: "admin" });
    const target = await makeUser(t);

    expect(await checkUserDelete(actorFor(admin.id), admin.id, db)).toEqual({ status: "own_account" });
    expect(await checkUserDelete(actorFor(admin.id), staff.id, db)).toEqual({ status: "staff" });
    expect(await checkUserDelete(actorFor(admin.id), randomUUID(), db)).toEqual({ status: "not_found" });
    expect(await checkUserDelete(actorFor(admin.id), target.id, db)).toEqual({
      status: "ok",
      target: { id: target.id, clerkId: target.clerkId, email: target.email },
    });
  });

  it("soft-deletes (row kept as DELETED) and audits, also when the webhook already did it", async () => {
    const t = token();
    const target = await makeUser(t);
    const actor = actorFor(null);

    await softDeleteUser(actor, target, db);
    await softDeleteUser(actor, target, db);

    expect((await db.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("DELETED");
    expect((await auditRows(target.id)).map((r) => r.action)).toEqual(["user.delete", "user.delete"]);
  });
});

describe("searchUsers", () => {
  it("needs 2+ characters and returns at most 5 active users", async () => {
    const t = token();
    for (let i = 0; i < 6; i++) await makeUser(t);
    const gone = await makeUser(t);
    await db.user.update({ where: { id: gone.id }, data: { status: "DELETED" } });

    expect(await searchUsers(" a ", db)).toEqual([]);
    const found = await searchUsers(t, db);
    expect(found).toHaveLength(5);
    expect(found.map((u) => u.id)).not.toContain(gone.id);
  });
});
