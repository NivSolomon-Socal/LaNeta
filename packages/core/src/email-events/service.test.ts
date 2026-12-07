import { randomUUID } from "node:crypto";
import { createPrismaClient, type EmailStatus } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createUserFromClerk } from "../users";
import { applyResendEmailEvent } from "./service";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];

async function newUser() {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  const { user } = await createUserFromClerk(
    { clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "https://img.example/a.png", signupMethod: "email" },
    db,
  );
  return user;
}

/** A user with one EmailLog; `resendId` null means the sender hasn't stored it yet. */
async function newLog(options: { status?: EmailStatus; resendId?: string | null } = {}) {
  const user = await newUser();
  const resendId = options.resendId === undefined ? `re_${randomUUID()}` : options.resendId;
  const log = await db.emailLog.create({
    data: { userId: user.id, subject: "Hola", recipient: user.email, status: options.status ?? "sent", resendMessageId: resendId },
  });
  return { user, log, resendId: resendId ?? `re_${randomUUID()}` };
}

function event(type: string, emailId: string | undefined, extra: Record<string, unknown> = {}, createdAt = "2026-12-07T10:00:00.000Z") {
  return { type, created_at: createdAt, data: { email_id: emailId, created_at: "2026-12-07T09:00:00.000Z", ...extra } };
}

const readLog = (id: string) => db.emailLog.findUniqueOrThrow({ where: { id } });
const readPrefs = (userId: string) => db.userPreferences.findUniqueOrThrow({ where: { userId } });

afterEach(async () => {
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("applyResendEmailEvent: statuses", () => {
  it("email.sent on a queued log sets sent", async () => {
    const { log, resendId } = await newLog({ status: "queued" });
    const result = await applyResendEmailEvent(event("email.sent", resendId), db);
    expect(result).toEqual({ outcome: "applied", emailLogId: log.id, changed: true, suppressedUserId: null });
    expect((await readLog(log.id)).status).toBe("sent");
  });

  it("email.delivered sets delivered and deliveredAt from the event time", async () => {
    const { log, resendId } = await newLog();
    await applyResendEmailEvent(event("email.delivered", resendId), db);
    const row = await readLog(log.id);
    expect(row.status).toBe("delivered");
    expect(row.deliveredAt?.toISOString()).toBe("2026-12-07T10:00:00.000Z");
  });

  it("email.bounced records Resend's bounce type and message", async () => {
    const { log, resendId } = await newLog({ status: "delivered" });
    await applyResendEmailEvent(event("email.bounced", resendId, { bounce: { type: "Transient", subType: "MailboxFull", message: "Mailbox full" } }), db);
    expect(await readLog(log.id)).toMatchObject({ status: "bounced", errorMessage: "Transient: Mailbox full" });
  });

  it("email.bounced without details is 'Bounced'", async () => {
    const { log, resendId } = await newLog();
    await applyResendEmailEvent(event("email.bounced", resendId), db);
    expect(await readLog(log.id)).toMatchObject({ status: "bounced", errorMessage: "Bounced" });
  });

  it("email.failed records failed.reason, or 'Delivery failed'", async () => {
    const a = await newLog();
    await applyResendEmailEvent(event("email.failed", a.resendId, { failed: { reason: "reached_daily_quota" } }), db);
    expect(await readLog(a.log.id)).toMatchObject({ status: "failed", errorMessage: "reached_daily_quota" });

    const b = await newLog();
    await applyResendEmailEvent(event("email.failed", b.resendId), db);
    expect(await readLog(b.log.id)).toMatchObject({ status: "failed", errorMessage: "Delivery failed" });
  });

  it("email.complained sets complained, even after delivered", async () => {
    const { log, resendId } = await newLog({ status: "delivered" });
    await applyResendEmailEvent(event("email.complained", resendId), db);
    expect(await readLog(log.id)).toMatchObject({ status: "complained", errorMessage: "Spam complaint" });
  });
});

describe("applyResendEmailEvent: order and repeats", () => {
  it("a late email.sent doesn't undo delivered", async () => {
    const { log, resendId } = await newLog({ status: "delivered" });
    const result = await applyResendEmailEvent(event("email.sent", resendId), db);
    expect(result).toMatchObject({ outcome: "applied", changed: false });
    expect((await readLog(log.id)).status).toBe("delivered");
  });

  it("a late email.delivered doesn't undo bounced or complained, but still records deliveredAt", async () => {
    const { log, resendId } = await newLog({ status: "complained" });
    await applyResendEmailEvent(event("email.delivered", resendId), db);
    const row = await readLog(log.id);
    expect(row.status).toBe("complained");
    expect(row.deliveredAt).not.toBeNull();
  });

  it("bounced and failed don't overwrite each other", async () => {
    const { log, resendId } = await newLog({ status: "bounced" });
    await applyResendEmailEvent(event("email.failed", resendId, { failed: { reason: "x" } }), db);
    expect((await readLog(log.id)).status).toBe("bounced");
  });

  it("keeps the first open and click; a repeat changes nothing", async () => {
    const { log, resendId } = await newLog({ status: "delivered" });
    expect(await applyResendEmailEvent(event("email.opened", resendId, {}, "2026-12-07T11:00:00.000Z"), db)).toMatchObject({ changed: true });
    expect(await applyResendEmailEvent(event("email.opened", resendId, {}, "2026-12-07T12:00:00.000Z"), db)).toMatchObject({ changed: false });
    await applyResendEmailEvent(event("email.clicked", resendId, {}, "2026-12-07T11:30:00.000Z"), db);
    await applyResendEmailEvent(event("email.clicked", resendId, {}, "2026-12-07T13:00:00.000Z"), db);

    const row = await readLog(log.id);
    expect(row.status).toBe("delivered");
    expect(row.openedAt?.toISOString()).toBe("2026-12-07T11:00:00.000Z");
    expect(row.clickedAt?.toISOString()).toBe("2026-12-07T11:30:00.000Z");
  });

  it("the same delivered event twice: the second changes nothing", async () => {
    const { log, resendId } = await newLog();
    await applyResendEmailEvent(event("email.delivered", resendId), db);
    const first = await readLog(log.id);
    expect(await applyResendEmailEvent(event("email.delivered", resendId, {}, "2026-12-07T15:00:00.000Z"), db)).toMatchObject({ changed: false });
    expect((await readLog(log.id)).deliveredAt).toEqual(first.deliveredAt);
  });

  it("uses the processing time when the event has no valid created_at", async () => {
    const { log, resendId } = await newLog();
    const before = Date.now();
    await applyResendEmailEvent({ type: "email.opened", created_at: "not a date", data: { email_id: resendId } }, db);
    expect((await readLog(log.id)).openedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });
});

describe("applyResendEmailEvent: finding the log", () => {
  it("falls back to the email_log_id tag and stores the Resend id", async () => {
    const { log } = await newLog({ resendId: null });
    const result = await applyResendEmailEvent(event("email.delivered", "re_new", { tags: { category: "welcome", email_log_id: log.id } }), db);
    expect(result).toMatchObject({ outcome: "applied", emailLogId: log.id });
    expect(await readLog(log.id)).toMatchObject({ resendMessageId: "re_new", status: "delivered" });
  });

  it("the tag fallback doesn't replace a Resend id already stored", async () => {
    const { log, resendId } = await newLog();
    await applyResendEmailEvent(event("email.delivered", "re_other", { tags: { email_log_id: log.id } }), db);
    expect((await readLog(log.id)).resendMessageId).toBe(resendId);
  });

  it("skips an event with no matching log", async () => {
    expect(await applyResendEmailEvent(event("email.delivered", `re_${randomUUID()}`), db)).toEqual({ outcome: "skipped", reason: "no matching log" });
    expect(await applyResendEmailEvent(event("email.delivered", `re_${randomUUID()}`, { tags: { email_log_id: randomUUID() } }), db)).toEqual({
      outcome: "skipped",
      reason: "no matching log",
    });
  });

  it("skips events without an email_id (contact.*, domain.*, malformed)", async () => {
    expect(await applyResendEmailEvent({ type: "contact.updated", data: { email: "a@example.com" } }, db)).toEqual({ outcome: "skipped", reason: "no email_id" });
    expect(await applyResendEmailEvent(event("email.delivered", undefined), db)).toEqual({ outcome: "skipped", reason: "no email_id" });
    expect(await applyResendEmailEvent("not an object", db)).toEqual({ outcome: "skipped", reason: "no email_id" });
  });

  it("ignores event types it doesn't track, writing nothing", async () => {
    const { log, resendId } = await newLog();
    for (const type of ["email.delivery_delayed", "email.received", "email.scheduled", "email.suppressed"]) {
      expect(await applyResendEmailEvent(event(type, resendId), db)).toEqual({ outcome: "ignored", type });
    }
    expect(await readLog(log.id)).toMatchObject({ status: "sent", errorMessage: null });
  });
});

describe("applyResendEmailEvent: suppression", () => {
  const allOff = { alerts: false, sportsAlerts: false, oddsAlerts: false, weeklyDigest: false, promotions: false };

  it("a hard (Permanent) bounce turns off every email preference", async () => {
    const { user, resendId } = await newLog();
    const result = await applyResendEmailEvent(event("email.bounced", resendId, { bounce: { type: "Permanent", subType: "General", message: "No such user" } }), db);
    expect(result).toMatchObject({ suppressedUserId: user.id });
    expect(await readPrefs(user.id)).toMatchObject(allOff);
  });

  it("a complaint turns off every email preference", async () => {
    const { user, resendId } = await newLog({ status: "delivered" });
    await applyResendEmailEvent(event("email.complained", resendId), db);
    expect(await readPrefs(user.id)).toMatchObject(allOff);
  });

  it("a soft (Transient) bounce changes no preferences", async () => {
    const { user, resendId } = await newLog();
    const result = await applyResendEmailEvent(event("email.bounced", resendId, { bounce: { type: "Transient", message: "Mailbox full" } }), db);
    expect(result).toMatchObject({ suppressedUserId: null });
    expect(await readPrefs(user.id)).toMatchObject({ alerts: true, sportsAlerts: true, oddsAlerts: true, promotions: true });
  });

  it("a user without a preferences row doesn't make it fail", async () => {
    const { user, log, resendId } = await newLog();
    await db.userPreferences.delete({ where: { userId: user.id } });
    await expect(applyResendEmailEvent(event("email.complained", resendId), db)).resolves.toMatchObject({ outcome: "applied" });
    expect((await readLog(log.id)).status).toBe("complained");
  });
});
