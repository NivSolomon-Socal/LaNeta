import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserFromClerk } from "../users";
import { resolveSubject } from "./overrides";
import type { EmailSender, OutgoingEmail, SendResult } from "./sender";
import { EmailSendError, sendNewUserAdminNotification, sendSignupEmails, sendWelcomeEmail, type SignupEmailUser } from "./service";
import { WELCOME_SUBJECT } from "./templates";
import { buildUnsubscribeUrl } from "./unsubscribe";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];

/** Records every send; answers with `next` (default: success). */
function fakeSender(next: () => SendResult | Promise<SendResult> = () => ({ ok: true, id: `re_${randomUUID()}` })) {
  const calls: { email: OutgoingEmail; idempotencyKey?: string }[] = [];
  const sender: EmailSender = {
    async send(email, options) {
      calls.push({ email, idempotencyKey: options?.idempotencyKey });
      return next();
    },
  };
  return { sender, calls };
}

async function newUser(): Promise<SignupEmailUser> {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  const { user } = await createUserFromClerk(
    { clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "https://img.example/a.png", signupMethod: "google" },
    db,
  );
  return { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, signupMethod: "google" };
}

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", "test-unsubscribe-secret");
  vi.stubEnv("EMAIL_FROM", "");
  vi.stubEnv("EMAIL_REPLY_TO", "");
  vi.stubEnv("ADMIN_NOTIFY_EMAILS", "team1@example.com,team2@example.com");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await db.emailTemplate.deleteMany({ where: { type: { in: ["welcome", "admin_new_user"] } } });
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("resolveSubject", () => {
  it("uses an active, non-empty override and ignores inactive or blank ones", async () => {
    expect(await resolveSubject("welcome", "Default", db)).toBe("Default");

    await db.emailTemplate.create({ data: { name: "Welcome", type: "welcome", subject: "Override", isActive: true } });
    expect(await resolveSubject("welcome", "Default", db)).toBe("Override");

    await db.emailTemplate.update({ where: { type: "welcome" }, data: { isActive: false } });
    expect(await resolveSubject("welcome", "Default", db)).toBe("Default");

    await db.emailTemplate.update({ where: { type: "welcome" }, data: { isActive: true, subject: "   " } });
    expect(await resolveSubject("welcome", "Default", db)).toBe("Default");
  });
});

describe("sendWelcomeEmail", () => {
  it("sends like laneta-server and records the EmailLog as sent", async () => {
    const user = await newUser();
    const { sender, calls } = fakeSender(() => ({ ok: true, id: "re_123" }));

    const { emailLogId, resendId } = await sendWelcomeEmail(user, { db, sender });

    expect(resendId).toBe("re_123");
    expect(calls).toHaveLength(1);
    const { email, idempotencyKey } = calls[0]!;
    const unsubscribeUrl = buildUnsubscribeUrl(user.id);
    expect(email).toMatchObject({
      from: "LA NETA <notifications@lanetamailer.com>",
      to: user.email,
      replyTo: "notifications@lanetamailer.com",
      subject: WELCOME_SUBJECT,
      tags: [
        { name: "category", value: "welcome" },
        { name: "email_log_id", value: emailLogId },
      ],
      headers: {
        "X-Entity-Ref-ID": emailLogId,
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
    expect(email.scheduledAt).toBeUndefined();
    expect(email.html).toContain("Hola Ana,");
    expect(idempotencyKey).toBe(`welcome:${user.id}`);

    const log = await db.emailLog.findUniqueOrThrow({ where: { id: emailLogId } });
    expect(log).toMatchObject({
      userId: user.id,
      recipient: user.email,
      subject: WELCOME_SUBJECT,
      status: "sent",
      resendMessageId: "re_123",
      contentJson: { type: "welcome", firstName: "Ana" },
    });
    expect(log.sentAt).toBeInstanceOf(Date);
  });

  it("uses the admin-edited subject when there is one", async () => {
    const user = await newUser();
    await db.emailTemplate.create({ data: { name: "Welcome", type: "welcome", subject: "Bienvenido", isActive: true } });
    const { sender, calls } = fakeSender();

    const { emailLogId } = await sendWelcomeEmail(user, { db, sender });

    expect(calls[0]!.email.subject).toBe("Bienvenido");
    expect((await db.emailLog.findUniqueOrThrow({ where: { id: emailLogId } })).subject).toBe("Bienvenido");
  });

  it("marks the EmailLog failed and throws when Resend refuses", async () => {
    const user = await newUser();
    const { sender } = fakeSender(() => ({ ok: false, error: "Invalid `to` field" }));

    await expect(sendWelcomeEmail(user, { db, sender })).rejects.toThrow(EmailSendError);

    const logs = await db.emailLog.findMany({ where: { userId: user.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "failed", errorMessage: "Invalid `to` field", resendMessageId: null, sentAt: null });
  });

  it("marks the EmailLog failed when the send throws (network error)", async () => {
    const user = await newUser();
    const { sender } = fakeSender(() => Promise.reject(new Error("network down")));

    await expect(sendWelcomeEmail(user, { db, sender })).rejects.toThrow("network down");
    const [log] = await db.emailLog.findMany({ where: { userId: user.id } });
    expect(log).toMatchObject({ status: "failed", errorMessage: "network down" });
  });

  it("writes nothing when UNSUBSCRIBE_SECRET is missing", async () => {
    const user = await newUser();
    vi.stubEnv("UNSUBSCRIBE_SECRET", "");
    const { sender, calls } = fakeSender();

    await expect(sendWelcomeEmail(user, { db, sender })).rejects.toThrow("UNSUBSCRIBE_SECRET is not set");
    expect(calls).toHaveLength(0);
    expect(await db.emailLog.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe("sendNewUserAdminNotification", () => {
  it("sends to ADMIN_NOTIFY_EMAILS without EmailLog, reply-to or unsubscribe headers", async () => {
    const user = await newUser();
    const { sender, calls } = fakeSender();

    expect(await sendNewUserAdminNotification(user, { db, sender })).toBe(true);

    expect(calls).toHaveLength(1);
    const { email, idempotencyKey } = calls[0]!;
    expect(email).toMatchObject({
      from: "LA NETA <notifications@lanetamailer.com>",
      to: ["team1@example.com", "team2@example.com"],
      subject: `New signup: ${user.email}`,
      tags: [{ name: "category", value: "admin_notification" }],
    });
    expect(email.replyTo).toBeUndefined();
    expect(email.headers).toBeUndefined();
    expect(email.html).toContain("Ana López");
    expect(email.html).toContain("GOOGLE");
    expect(idempotencyKey).toBe(`admin_new_user:${user.id}`);
    expect(await db.emailLog.count({ where: { userId: user.id } })).toBe(0);
  });

  it("uses the admin-edited subject when there is one", async () => {
    const user = await newUser();
    await db.emailTemplate.create({ data: { name: "Admin new user", type: "admin_new_user", subject: "Nuevo registro", isActive: true } });
    const { sender, calls } = fakeSender();

    await sendNewUserAdminNotification(user, { db, sender });
    expect(calls[0]!.email.subject).toBe("Nuevo registro");
  });

  it("sends nothing when ADMIN_NOTIFY_EMAILS is empty", async () => {
    vi.stubEnv("ADMIN_NOTIFY_EMAILS", "");
    const { sender, calls } = fakeSender();
    expect(await sendNewUserAdminNotification(await newUser(), { db, sender })).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("logs and returns false when Resend refuses or throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newUser();

    expect(await sendNewUserAdminNotification(user, { db, sender: fakeSender(() => ({ ok: false, error: "rate limited" })).sender })).toBe(false);
    expect(await sendNewUserAdminNotification(user, { db, sender: fakeSender(() => Promise.reject(new Error("network down"))).sender })).toBe(false);
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe("sendSignupEmails", () => {
  it("sends the welcome email and the team notification", async () => {
    const user = await newUser();
    const { sender, calls } = fakeSender();

    expect(await sendSignupEmails(user, { db, sender })).toEqual({ welcome: true, adminNotification: true });
    expect(calls.map((c) => c.idempotencyKey).sort()).toEqual([`admin_new_user:${user.id}`, `welcome:${user.id}`]);
  });

  it("never throws: failures are logged and reported", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newUser();
    const { sender } = fakeSender(() => Promise.reject(new Error("network down")));

    expect(await sendSignupEmails(user, { db, sender })).toEqual({ welcome: false, adminNotification: false });
  });
});
