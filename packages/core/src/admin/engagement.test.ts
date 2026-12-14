import { randomUUID } from "node:crypto";
import { createPrismaClient, type EmailStatus } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  BOUNCE_RATE_THRESHOLD,
  ENGAGEMENT_SEGMENTS,
  checkDeliverabilityRates,
  classifyEngagement,
  COMPLAINT_RATE_THRESHOLD,
  DeliverabilityAlert,
  evaluateDeliverability,
  suppressConsecutiveUnopenedUsers,
  SYSTEM_ACTOR,
  getEngagementCounts,
  getEngagementSegment,
  getSegmentUserIds,
  getUserIdsBySegment,
  isEngagementSegment,
  listEngagementUsers,
  segmentWhere,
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

describe("segmentWhere", () => {
  it("puts every user in the segment classifyEngagement gives them, and in no other", async () => {
    const t = token();
    type Mail = { status?: EmailStatus; openedAt?: Date; clickedAt?: Date; deliveredAt?: Date; createdAt?: Date };
    const cases: Record<string, Mail[]> = {
      noEmails: [],
      onlyOldEmails: [{ deliveredAt: ago(9), createdAt: ago(9) }],
      oldEmailOpenedRecently: [{ openedAt: ago(1), deliveredAt: ago(9), createdAt: ago(9) }],
      opened: [{ openedAt: ago(2.9), deliveredAt: ago(4), createdAt: ago(4) }],
      clickedOnly: [{ clickedAt: ago(1), deliveredAt: ago(5), createdAt: ago(5) }],
      openedTooLongAgo: [{ openedAt: ago(3.1), deliveredAt: ago(6), createdAt: ago(6) }],
      deliveredRecently: [{ deliveredAt: ago(2.9), createdAt: ago(2.9) }],
      openedOldDeliveredNew: [
        { openedAt: ago(5), deliveredAt: ago(6), createdAt: ago(6) },
        { deliveredAt: ago(1), createdAt: ago(1) },
      ],
      deliveredTooLongAgo: [{ deliveredAt: ago(3.1), createdAt: ago(3.1) }],
      neverDelivered: [{ status: "queued", createdAt: ago(1) }],
      bouncedOnly: [{ status: "bounced", createdAt: ago(2) }],
    };
    const users: Record<string, string> = {};
    for (const [name, mails] of Object.entries(cases)) {
      const user = await makeUser(t);
      users[name] = user.id;
      for (const mail of mails) await db.emailLog.create({ data: { userId: user.id, subject: "s", status: mail.status ?? "delivered", ...mail } });
    }

    const now = new Date();
    const ids = Object.values(users);
    const matched = Object.fromEntries(
      await Promise.all(
        ENGAGEMENT_SEGMENTS.map(async (segment) => [
          segment,
          (await db.user.findMany({ where: { AND: [{ id: { in: ids } }, segmentWhere(segment, now)] }, select: { id: true } })).map((u) => u.id),
        ]),
      ),
    ) as Record<string, string[]>;

    const expected: Record<string, string> = {
      noEmails: "active",
      onlyOldEmails: "active",
      oldEmailOpenedRecently: "active",
      opened: "active",
      clickedOnly: "active",
      openedTooLongAgo: "dead",
      deliveredRecently: "cooling",
      openedOldDeliveredNew: "cooling",
      deliveredTooLongAgo: "dead",
      neverDelivered: "dead",
      bouncedOnly: "dead",
    };
    for (const [name, id] of Object.entries(users)) {
      const single = await getEngagementSegment(id, db);
      expect(single, name).toBe(expected[name]);
      const inSegments = ENGAGEMENT_SEGMENTS.filter((segment) => matched[segment]!.includes(id));
      expect(inSegments, name).toEqual([single]);
    }
  });

  it("never includes deleted users", async () => {
    const user = await makeUser(token(), undefined, true);
    for (const segment of ENGAGEMENT_SEGMENTS) {
      expect(await db.user.count({ where: { AND: [{ id: user.id }, segmentWhere(segment)] } })).toBe(0);
    }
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

describe("suppressConsecutiveUnopenedUsers", () => {
  /** A user with these delivered emails, newest first (o = opened, c = clicked, - = neither). */
  async function userWithEmails(pattern: string, alerts = true) {
    const user = await makeUser(token());
    if (!alerts) await db.userPreferences.update({ where: { userId: user.id }, data: { alerts: false } });
    await db.emailLog.createMany({
      data: [...pattern].map((mark, i) => ({
        userId: user.id,
        subject: "s",
        status: "delivered" as const,
        deliveredAt: ago(i + 1),
        openedAt: mark === "o" ? ago(i + 1) : null,
        clickedAt: mark === "c" ? ago(i + 1) : null,
      })),
    });
    return user;
  }
  const alerts = async (id: string) => (await db.userPreferences.findUniqueOrThrow({ where: { userId: id } })).alerts;

  it("turns alerts off only when the last 5 delivered emails were all unopened, and audits it", async () => {
    const fiveUnopened = await userWithEmails("-----");
    const olderOpenOnly = await userWithEmails("-----o"); // the open is the 6th newest: still suppressed
    const four = await userWithEmails("----");
    const opened = await userWithEmails("--o--");
    const clicked = await userWithEmails("c----");
    const alreadyOff = await userWithEmails("-----", false);

    const before = await db.auditLog.count({ where: { action: "email.suppress_unopened" } });
    const count = await suppressConsecutiveUnopenedUsers(SYSTEM_ACTOR, 5, db);
    expect(count).toBeGreaterThanOrEqual(2);

    expect(await alerts(fiveUnopened.id)).toBe(false);
    expect(await alerts(olderOpenOnly.id)).toBe(false);
    expect(await alerts(four.id)).toBe(true);
    expect(await alerts(opened.id)).toBe(true);
    expect(await alerts(clicked.id)).toBe(true);
    expect(await alerts(alreadyOff.id)).toBe(false);

    const rows = await db.auditLog.findMany({ where: { action: "email.suppress_unopened" }, orderBy: { createdAt: "desc" }, take: 1 });
    expect(await db.auditLog.count({ where: { action: "email.suppress_unopened" } })).toBe(before + 1);
    expect(rows[0]).toMatchObject({ adminId: null, ipAddress: null, details: { suppressed: count, limit: 5 } });
    await db.auditLog.delete({ where: { id: rows[0]!.id } });
  });

  it("only counts delivered emails", async () => {
    const user = await makeUser(token());
    await db.emailLog.createMany({
      data: Array.from({ length: 5 }, () => ({ userId: user.id, subject: "s", status: "bounced" as const, deliveredAt: ago(1) })),
    });
    await suppressConsecutiveUnopenedUsers(SYSTEM_ACTOR, 5, db);
    expect(await alerts(user.id)).toBe(true);
    const [row] = await db.auditLog.findMany({ where: { action: "email.suppress_unopened" }, orderBy: { createdAt: "desc" }, take: 1 });
    if (row) await db.auditLog.delete({ where: { id: row.id } });
  });

  it("rejects a limit that is not a positive integer", async () => {
    await expect(suppressConsecutiveUnopenedUsers(SYSTEM_ACTOR, 0, db)).rejects.toThrow("positive integer");
  });
});

describe("deliverability rates", () => {
  it("evaluateDeliverability: null when nothing was sent, alerts at or over the thresholds", () => {
    expect(evaluateDeliverability({ sent: 0, bounced: 0, complained: 0 })).toBeNull();
    expect(evaluateDeliverability({ sent: 10_000, bounced: 100, complained: 1 })).toEqual({
      rates: { sent: 10_000, bounced: 100, complained: 1, bounceRate: 0.01, complaintRate: 0.0001 },
      alerts: [],
    });
    const bad = evaluateDeliverability({ sent: 10_000, bounced: BOUNCE_RATE_THRESHOLD * 10_000, complained: COMPLAINT_RATE_THRESHOLD * 10_000 });
    expect(bad?.alerts).toEqual([
      "Bounce rate 3.00% exceeds 3% threshold",
      "Complaint rate 0.050% exceeds 0.05% threshold",
    ]);
  });

  it("checkDeliverabilityRates counts the last 7 days and throws DeliverabilityAlert when a rate is too high", async () => {
    // The table is shared, so compare against the counts it already has.
    const user = await makeUser(token());
    const before = await checkDeliverabilityRates(db, async () => true).catch((error: unknown) => (error as DeliverabilityAlert).rates);
    const base = before ?? { sent: 0, bounced: 0, complained: 0 };
    // Enough complaints to cross the threshold whatever was there before.
    const extra = Math.max(10, Math.ceil(base.sent * COMPLAINT_RATE_THRESHOLD * 2) + 1);
    await db.emailLog.createMany({
      data: [
        ...Array.from({ length: extra }, () => ({ userId: user.id, subject: "s", status: "complained" as const })),
        { userId: user.id, subject: "s", status: "queued" as const }, // not sent: not counted
        { userId: user.id, subject: "s", status: "bounced" as const, createdAt: ago(8) }, // outside the window
      ],
    });
    const notify = vi.fn(async (_alert: unknown) => true);
    const error = await checkDeliverabilityRates(db, notify).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(DeliverabilityAlert);
    // The alert email went out once, with the same rates, before the run failed.
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0]![0]).toMatchObject({ rates: (error as DeliverabilityAlert).rates, alerts: [expect.stringContaining("Complaint rate")] });

    // A failing email doesn't hide the alert.
    const failing = vi.fn(async () => { throw new Error("resend down"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(checkDeliverabilityRates(db, failing)).rejects.toBeInstanceOf(DeliverabilityAlert);
    expect(failing).toHaveBeenCalledOnce();
    expect((error as DeliverabilityAlert).message).toContain("Complaint rate");
    // Other test files may write emails at the same time, so at least our rows.
    const rates = (error as DeliverabilityAlert).rates;
    expect(rates.sent).toBeGreaterThanOrEqual(base.sent + extra);
    expect(rates.complained).toBeGreaterThanOrEqual(base.complained + extra);
  });
});

describe("checkDeliverabilityRates without an alert", () => {
  const counts = (sent: number, bounced: number, complained: number) =>
    ({ $queryRaw: async () => [{ sent: BigInt(sent), bounced: BigInt(bounced), complained: BigInt(complained) }] }) as unknown as typeof db;

  it("sends no email when the rates are under the thresholds, or nothing was sent", async () => {
    const notify = vi.fn(async (_alert: unknown) => true);
    expect(await checkDeliverabilityRates(counts(10_000, 100, 1), notify)).toMatchObject({ sent: 10_000, bounceRate: 0.01 });
    expect(await checkDeliverabilityRates(counts(0, 0, 0), notify)).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it("emails and fails at the threshold", async () => {
    const notify = vi.fn(async (_alert: unknown) => true);
    await expect(checkDeliverabilityRates(counts(100, 3, 0), notify)).rejects.toThrow("Bounce rate 3.00% exceeds 3% threshold");
    expect(notify).toHaveBeenCalledOnce();
  });
});
