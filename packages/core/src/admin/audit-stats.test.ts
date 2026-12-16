import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { auditLogCsv, INTERNAL_ADMIN, listAuditLog, recordAdminAction } from "./audit";
import { parseDateRange } from "./filters";
import { getAdminStats } from "./stats";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];
const auditActions: string[] = [];

async function makeAdmin(firstName: string) {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  return db.user.create({ data: { clerkId, email: `${clerkId}@example.com`, firstName, role: "admin" } });
}
/** A unique action name per test, so other files' audit rows never match. */
function action(name: string) {
  const unique = `test.${randomUUID().slice(0, 8)}.${name}`;
  auditActions.push(unique);
  return unique;
}

afterEach(async () => {
  await db.auditLog.deleteMany({ where: { action: { in: auditActions.splice(0) } } });
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
});
afterAll(() => db.$disconnect());

describe("audit log", () => {
  it("lists by action with the admin, or the internal stand-in when there is none", async () => {
    const admin = await makeAdmin("Lia");
    const [byAdmin, byKey] = [action("ban"), action("unban")];
    await recordAdminAction(db, { adminId: admin.id, ipAddress: "198.51.100.1" }, { action: byAdmin, targetType: "user", targetId: "t1" });
    await recordAdminAction(db, { adminId: null, ipAddress: null }, { action: byKey, details: { x: 1 } });

    const result = await listAuditLog(new URLSearchParams(`action=${byAdmin},${byKey}`), db);

    expect(result.total).toBe(2);
    const adminOf = new Map(result.logs.map((l) => [l.action, l.admin.firstName]));
    expect(adminOf).toEqual(new Map([[byAdmin, "Lia"], [byKey, INTERNAL_ADMIN.firstName]]));
    const csv = auditLogCsv(result.logs).split("\n");
    expect(csv[0]).toBe("createdAt,action,targetType,targetId,adminEmail,adminName,ipAddress,details");
    expect(csv.find((line) => line.includes(byKey))).toContain(`${byKey},,,internal,Internal,,"{""x"":1}"`);
  });

  it("filters by admin, search and date range", async () => {
    const admin = await makeAdmin("Searchable");
    const name = action("role_change");
    await recordAdminAction(db, { adminId: admin.id, ipAddress: null }, { action: name });

    expect((await listAuditLog(new URLSearchParams(`adminId=${admin.id}`), db)).total).toBe(1);
    expect((await listAuditLog(new URLSearchParams(`search=${name.slice(5, 13)}`), db)).total).toBe(1);
    expect((await listAuditLog(new URLSearchParams(`action=${name}&to=2000-01-01`), db)).total).toBe(0);
  });
});

describe("parseDateRange", () => {
  it("prefers from/to, else days (1-365), else nothing", () => {
    expect(parseDateRange("2025-01-01", null)).toEqual({ gte: new Date("2025-01-01") });
    expect(parseDateRange(null, null, "9999")!.gte!.getTime()).toBeGreaterThan(Date.now() - 366 * 86_400_000);
    expect(parseDateRange("nope", "nope")).toBeNull();
    // a date-only `to` includes that whole day; a full time stays as given
    expect(parseDateRange(null, "2026-12-15")).toEqual({ lte: new Date("2026-12-15T23:59:59.999Z") });
    expect(parseDateRange("2026-12-15", "2026-12-15")).toEqual({ gte: new Date("2026-12-15T00:00:00.000Z"), lte: new Date("2026-12-15T23:59:59.999Z") });
    expect(parseDateRange(null, "2026-12-15T10:00:00Z")).toEqual({ lte: new Date("2026-12-15T10:00:00Z") });
  });
});

describe("stats", () => {
  it("has the old keys; recent users skip deleted ones; onlineUsers is 0", async () => {
    const future = new Date(Date.now() + 365 * 86_400_000);
    const [active, deleted] = [`user_test_${randomUUID()}`, `user_test_${randomUUID()}`];
    clerkIds.push(active, deleted);
    await db.user.create({ data: { clerkId: active, email: `${active}@example.com`, createdAt: future } });
    await db.user.create({ data: { clerkId: deleted, email: `${deleted}@example.com`, createdAt: future, status: "DELETED" } });

    const stats = await getAdminStats(db);

    expect(Object.keys(stats)).toEqual([
      "totalUsers",
      "newUsersLast7Days",
      "newUsersLast30Days",
      "onlineUsers",
      "onboardingCompleted",
      "alertsEnabled",
      "usersByRole",
      "usersBySubscription",
      "recentUsers",
    ]);
    expect(stats.onlineUsers).toBe(0);
    expect(stats.recentUsers[0]!.email).toBe(`${active}@example.com`);
    expect(stats.recentUsers.map((u) => u.email)).not.toContain(`${deleted}@example.com`);
  });
});
