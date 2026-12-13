import { randomUUID } from "node:crypto";
import { createPrismaClient, type EmailStatus } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  classifyEngagement,
  getEngagementCounts,
  getEngagementSegment,
  getSegmentUserIds,
  getUserIdsBySegment,
  isEngagementSegment,
  listEngagementUsers,
  suppressDeadUsers,
} from "./engagement";
import { listUsers } from "./users";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);

async function makeUser(
  token: string,
  mail?: { status?: EmailStatus; openedAt?: Date; deliveredAt?: Date; createdAt?: Date },
  deleted = false,
  firstName?: string,
) {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const user = await db.user.create({
    data: { clerkId, email: `${token}-${clerkId}@example.com`, firstName, status: deleted ? "DELETED" : "ACTIVE", preferences: { create: {} } },
  });
  if (mail) {
    await db.emailLog.create({
      data: { userId: user.id, subject: "s", status: mail.status ?? "delivered", ...mail },
    });
  }
  return user;
}
const token = () => `eng${randomUUID().slice(0, 8)}`;

afterEach(async () => {
  const ids = clerkIds.splice(0);
  const users = await db.user.findMany({ where: { clerkId: { in: ids } }, select: { id: true } });
  await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
});
afterAll(() => db.$disconnect());

describe("classifyEngagement", () => {
  const none = { lastOpened: null, lastClicked: null, lastDelivered: null };
  const now = Date.now();
  it("follows the 7 day / 3 day rules", () => {
    expect(classifyEngagement({ total: 0, ...none })).toBe("active");
    expect(classifyEngagement({ total: 2, ...none, lastOpened: ago(1) }, now)).toBe("active");
    expect(classifyEngagement({ total: 2, ...none, lastClicked: ago(2) }, now)).toBe("active");
    expect(classifyEngagement({ total: 2, ...none, lastOpened: ago(5), lastDelivered: ago(1) }, now)).toBe("cooling");
    expect(classifyEngagement({ total: 2, ...none, lastDelivered: ago(5) }, now)).toBe("dead");
    expect(classifyEngagement({ total: 1, ...none }, now)).toBe("dead");
  });
});

describe("segments", () => {
  async function fixture() {
    const t = token();
    const quiet = await makeUser(t);
    const opened = await makeUser(t, { openedAt: ago(1), deliveredAt: ago(2), createdAt: ago(2) });
    const cooling = await makeUser(t, { deliveredAt: ago(1), createdAt: ago(1) });
    const dead = await makeUser(t, { deliveredAt: ago(5), createdAt: ago(5) });
    const oldMail = await makeUser(t, { deliveredAt: ago(20), createdAt: ago(20) });
    const deleted = await makeUser(t, { deliveredAt: ago(5), createdAt: ago(5) }, true);
    return { t, quiet, opened, cooling, dead, oldMail, deleted };
  }

  it("getUserIdsBySegment / getSegmentUserIds: active users only", async () => {
    const f = await fixture();
    const active = await getUserIdsBySegment("active", db);
    const cooling = await getUserIdsBySegment("cooling", db);
    const dead = await getUserIdsBySegment("dead", db);
    expect(active).toEqual(expect.arrayContaining([f.quiet.id, f.opened.id, f.oldMail.id]));
    expect(cooling).toContain(f.cooling.id);
    expect(dead).toContain(f.dead.id);
    expect([...active, ...cooling, ...dead]).not.toContain(f.deleted.id);
    expect(active).not.toContain(f.dead.id);

    const all = await getSegmentUserIds(db);
    expect(all.dead).toContain(f.dead.id);
    expect(all.cooling).not.toContain(f.dead.id);
  });

  it("getEngagementSegment matches the bulk query", async () => {
    const f = await fixture();
    expect(await getEngagementSegment(f.quiet.id, db)).toBe("active");
    expect(await getEngagementSegment(f.opened.id, db)).toBe("active");
    expect(await getEngagementSegment(f.cooling.id, db)).toBe("cooling");
    expect(await getEngagementSegment(f.dead.id, db)).toBe("dead");
    expect(await getEngagementSegment(f.oldMail.id, db)).toBe("active");
  });

  it("listUsers filters by segment, alone or with a list, stacked with other filters", async () => {
    const f = await fixture();
    const ids = async (query: string) => (await listUsers(new URLSearchParams(`search=${f.t}&${query}`), db)).users.map((u) => u.id).sort();
    expect(await ids("segment=dead")).toEqual([f.dead.id]);
    expect(await ids("segment=cooling,dead")).toEqual([f.cooling.id, f.dead.id].sort());
    expect(await ids("segment=active")).toEqual([f.quiet.id, f.opened.id, f.oldMail.id].sort());
    expect(await ids("segment=bogus")).toHaveLength(5);
  });

  it("suppressDeadUsers turns alerts off for dead users only and audits it", async () => {
    const f = await fixture();
    const before = await db.auditLog.count({ where: { action: "email.suppress" } });
    const count = await suppressDeadUsers({ adminId: null, ipAddress: "203.0.113.7" }, db);
    expect(count).toBeGreaterThanOrEqual(1);

    const alerts = async (id: string) => (await db.userPreferences.findUniqueOrThrow({ where: { userId: id } })).alerts;
    expect(await alerts(f.dead.id)).toBe(false);
    expect(await alerts(f.cooling.id)).toBe(true);
    expect(await alerts(f.quiet.id)).toBe(true);

    const rows = await db.auditLog.findMany({ where: { action: "email.suppress" }, orderBy: { createdAt: "desc" }, take: 1 });
    expect(await db.auditLog.count({ where: { action: "email.suppress" } })).toBe(before + 1);
    expect(rows[0]).toMatchObject({ adminId: null, details: { suppressed: count }, ipAddress: "203.0.113.7" });
    // The row this test wrote has no target to clean up by; remove it here.
    await db.auditLog.delete({ where: { id: rows[0]!.id } });
  });
});

describe("engagement routes' queries", () => {
  it("isEngagementSegment tells the three names from ids", () => {
    expect(["active", "cooling", "dead"].every(isEngagementSegment)).toBe(true);
    expect(isEngagementSegment("all_subscribers")).toBe(false);
    expect(isEngagementSegment("00000000-0000-0000-0000-000000000000")).toBe(false);
  });

  it("counts add up and include a new user (no emails = active)", async () => {
    const before = await getEngagementCounts(db);
    expect(before.total).toBe(before.active + before.cooling + before.dead);
    await makeUser(token());
    const after = await getEngagementCounts(db);
    expect(after.active).toBe(before.active + 1);
    expect(after.total).toBe(before.total + 1);
  });

  it("lists a segment's users newest first with search and paging; deleted users are not in it", async () => {
    const t = token();
    const a = await makeUser(t, undefined, false, `Zulema${t}`);
    await makeUser(t, undefined, false, "Other");
    await makeUser(t, undefined, true);

    const found = await listEngagementUsers("active", new URLSearchParams(`search=${t}`), db);
    expect(found).toMatchObject({ segment: "active", total: 2, page: 1, limit: 20, totalPages: 1 });
    expect(Object.keys(found.users[0]!).sort()).toEqual(["clickId", "createdAt", "email", "firstName", "id", "lastName", "lastSignedInAt", "network", "role"]);

    const byName = await listEngagementUsers("active", new URLSearchParams(`search=zulema${t}&limit=1`), db);
    expect(byName.users.map((u) => u.id)).toEqual([a.id]);
    expect((await listEngagementUsers("dead", new URLSearchParams(`search=${t}`), db)).total).toBe(0);
  });
});
