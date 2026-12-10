import { randomUUID } from "node:crypto";
import { createPrismaClient, type EmailStatus } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EmailSender, OutgoingEmail } from "../email/sender";
import { emailLogsCsv, getEmailStats, listEmailLogs, sendTestEmail } from "./email-ops";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];
const sent: OutgoingEmail[] = [];
let failWith: string | null = null;
const sender: EmailSender = {
  async send(email) {
    if (failWith) return { ok: false, error: failWith };
    sent.push(email);
    return { ok: true, id: "re_test_1" };
  },
};
const actor = { adminId: null, ipAddress: "203.0.113.7" };

beforeEach(() => {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  sent.length = 0;
  failWith = null;
});
afterEach(async () => {
  await db.auditLog.deleteMany({ where: { action: "email.test_sent", details: { path: ["to"], string_contains: "@email-ops.test" } } });
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
});
afterAll(() => db.$disconnect());

async function makeLogs(token: string, rows: { status: EmailStatus; openedAt?: Date; clickedAt?: Date; createdAt?: Date }[]) {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const user = await db.user.create({ data: { clerkId, email: `${token}-${clerkId}@example.com`, preferences: { create: {} } } });
  for (const row of rows) {
    await db.emailLog.create({ data: { userId: user.id, subject: `subj ${token}`, ...row } });
  }
  return user;
}

describe("sendTestEmail", () => {
  it("validates input with the old rules", async () => {
    expect(await sendTestEmail(actor, {}, { db, sender })).toEqual({ status: "missing_fields" });
    expect(await sendTestEmail(actor, { to: "a@b.c" }, { db, sender })).toEqual({ status: "missing_fields" });
    expect(await sendTestEmail(actor, { to: "a@b.c", type: "odds_movement" }, { db, sender })).toEqual({ status: "invalid_type" });
    expect(sent).toHaveLength(0);
  });

  it("sends the sample with the test tag and audits it", async () => {
    const to = `${randomUUID().slice(0, 8)}@email-ops.test`;
    for (const type of ["welcome", "admin_notification"]) {
      expect(await sendTestEmail(actor, { to, type }, { db, sender })).toEqual({ status: "sent", resendId: "re_test_1" });
    }
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ to, tags: [{ name: "category", value: "test" }] });
    const rows = await db.auditLog.findMany({ where: { action: "email.test_sent", details: { path: ["to"], equals: to } } });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ targetType: "email", adminId: null, ipAddress: "203.0.113.7" });
  });

  it("reports a refused send without auditing it", async () => {
    const to = `${randomUUID().slice(0, 8)}@email-ops.test`;
    failWith = "domain not verified";
    expect(await sendTestEmail(actor, { to, type: "welcome" }, { db, sender })).toEqual({ status: "failed", error: "domain not verified" });
    expect(await db.auditLog.count({ where: { action: "email.test_sent", details: { path: ["to"], equals: to } } })).toBe(0);
  });
});

describe("listEmailLogs", () => {
  it("filters, searches, pages and exports CSV", async () => {
    const t = `eml${randomUUID().slice(0, 8)}`;
    const user = await makeLogs(t, [
      { status: "delivered" },
      { status: "bounced" },
      { status: "failed" },
    ]);
    const list = (q: string) => listEmailLogs(new URLSearchParams(`search=${t}&${q}`), db);

    const all = await list("");
    expect(all).toMatchObject({ total: 3, page: 1, limit: 20, totalPages: 1 });
    expect(all.logs[0]!.user).toMatchObject({ id: user.id });
    expect((await list("status=bounced")).total).toBe(1);
    expect((await list("status=bounced,failed,bogus")).total).toBe(2);
    expect((await list("status=bogus")).total).toBe(3);
    expect(await list("limit=2&page=2")).toMatchObject({ total: 3, totalPages: 2, logs: [expect.anything()] });
    expect((await list("days=1")).total).toBe(3);

    // the address is not in the log: search and sort go through the user's email
    const byEmail = await listEmailLogs(new URLSearchParams(`search=${user.email}&sortBy=recipient&sortDir=asc`), db);
    expect(byEmail.total).toBe(3);
    expect(JSON.stringify(all.logs)).not.toContain('"recipient"');

    const csv = emailLogsCsv(all.logs).split("\n");
    expect(csv[0]).toBe("id,subject,status,sentAt,deliveredAt,openedAt,clickedAt,errorMessage,userId,userEmail,createdAt");
    expect(csv).toHaveLength(4);
  });
});

describe("getEmailStats", () => {
  it("returns the shape and clamps days", async () => {
    const t = `ems${randomUUID().slice(0, 8)}`;
    await makeLogs(t, [
      { status: "delivered", openedAt: new Date(), clickedAt: new Date() },
      { status: "delivered" },
      { status: "bounced" },
      { status: "sent" },
    ]);
    const stats = await getEmailStats(new URLSearchParams("days=1000"), db);
    expect(stats.period).toBe("365 days");
    expect((await getEmailStats(new URLSearchParams("days=abc"), db)).period).toBe("30 days");
    expect(stats.total).toBeGreaterThanOrEqual(4);
    expect(stats.sent).toBeGreaterThanOrEqual(3);
    expect(Object.keys(stats)).toEqual([
      "period", "total", "queued", "sent", "delivered", "bounced", "failed", "opened", "clicked", "openRate", "clickRate", "bounceRate",
    ]);
  });
});
