import { randomBytes, randomUUID } from "node:crypto";
import { Webhook } from "svix";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";

// Real event handling by default; a test can make the next call fail (database down).
const failNext = vi.hoisted(() => ({ apply: false }));
vi.mock("@laneta/core/email-events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@laneta/core/email-events")>();
  return {
    ...actual,
    applyResendEmailEvent: (...args: Parameters<typeof actual.applyResendEmailEvent>) => {
      if (failNext.apply) {
        failNext.apply = false;
        return Promise.reject(new Error("database unavailable"));
      }
      return actual.applyResendEmailEvent(...args);
    },
  };
});

const { POST } = await import("./route");

// A real signing secret, so these tests exercise the actual Svix signature check.
const SECRET = `whsec_${randomBytes(24).toString("base64")}`;

function signedRequest(payload: object, secret = SECRET): Request {
  const body = JSON.stringify(payload);
  const id = `msg_${randomUUID()}`;
  const timestamp = new Date();
  return new Request("http://localhost/api/webhooks/resend", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "svix-id": id,
      "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "svix-signature": new Webhook(secret).sign(id, timestamp, body),
    },
    body,
  });
}

async function newLog() {
  const user = await createTestUser();
  const resendId = `re_${randomUUID()}`;
  const log = await testDb.emailLog.create({
    data: { userId: user.id, subject: "Hola", recipient: user.email, status: "sent", resendMessageId: resendId },
  });
  return { user, log, resendId };
}

function emailEvent(type: string, emailId: string, extra: Record<string, unknown> = {}) {
  return { type, created_at: "2026-12-07T10:00:00.000Z", data: { email_id: emailId, ...extra } };
}

beforeEach(() => {
  process.env.RESEND_WEBHOOK_SECRET = SECRET;
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("POST /api/webhooks/resend — verification", () => {
  it("500 when the secret is not configured", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.RESEND_WEBHOOK_SECRET;
    const res = await POST(signedRequest(emailEvent("email.delivered", "re_x")));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Webhook secret not configured" });
  });

  it("400 when svix headers are missing", async () => {
    const res = await POST(new Request("http://localhost/api/webhooks/resend", { method: "POST", body: "{}" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Missing svix headers" });
  });

  it("400 when the signature is from another secret, and nothing changes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { log, resendId } = await newLog();
    const other = `whsec_${randomBytes(24).toString("base64")}`;
    const res = await POST(signedRequest(emailEvent("email.delivered", resendId), other));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Webhook verification failed" });
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("sent");
  });

  it("400 when the body was changed after signing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const signed = signedRequest(emailEvent("email.delivered", "re_x"));
    const tampered = new Request(signed.url, { method: "POST", headers: signed.headers, body: JSON.stringify(emailEvent("email.complained", "re_x")) });
    expect((await POST(tampered)).status).toBe(400);
  });
  it("400 when a correctly signed body isn't JSON", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const id = `msg_${randomUUID()}`;
    const timestamp = new Date();
    const res = await POST(
      new Request("http://localhost/api/webhooks/resend", {
        method: "POST",
        headers: {
          "svix-id": id,
          "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
          "svix-signature": new Webhook(SECRET).sign(id, timestamp, "not json"),
        },
        body: "not json",
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Webhook verification failed" });
  });
});

describe("POST /api/webhooks/resend — events", () => {
  it("email.delivered updates the EmailLog: 200 { received: true }", async () => {
    const { log, resendId } = await newLog();
    const res = await POST(signedRequest(emailEvent("email.delivered", resendId)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    const row = await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } });
    expect(row.status).toBe("delivered");
    expect(row.deliveredAt?.toISOString()).toBe("2026-12-07T10:00:00.000Z");
  });

  it("a hard bounce marks the log bounced and turns off the user's email preferences", async () => {
    const { user, log, resendId } = await newLog();
    const res = await POST(signedRequest(emailEvent("email.bounced", resendId, { bounce: { type: "Permanent", subType: "General", message: "No such user" } })));
    expect(res.status).toBe(200);
    expect(await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).toMatchObject({ status: "bounced", errorMessage: "Permanent: No such user" });
    expect(await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({
      alerts: false,
      sportsAlerts: false,
      oddsAlerts: false,
      weeklyDigest: false,
      promotions: false,
    });
  });

  it("a repeated delivery is acknowledged and changes nothing", async () => {
    const { log, resendId } = await newLog();
    const payload = emailEvent("email.opened", resendId);
    await POST(signedRequest(payload));
    const first = await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } });
    const res = await POST(signedRequest({ ...payload, created_at: "2026-12-07T18:00:00.000Z" }));
    expect(res.status).toBe(200);
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).openedAt).toEqual(first.openedAt);
  });

  it("200 with skipped when no EmailLog matches", async () => {
    const res = await POST(signedRequest(emailEvent("email.delivered", `re_${randomUUID()}`)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, skipped: "no matching log" });
  });

  it("200 with skipped for events without an email_id", async () => {
    const res = await POST(signedRequest({ type: "contact.updated", created_at: "2026-12-07T10:00:00.000Z", data: { email: "a@example.com" } }));
    expect(await res.json()).toEqual({ received: true, skipped: "no email_id" });
  });

  it("acknowledges event types it doesn't track (inbound email, delivery delayed)", async () => {
    const { log, resendId } = await newLog();
    for (const type of ["email.received", "email.delivery_delayed"]) {
      const res = await POST(signedRequest(emailEvent(type, resendId)));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true });
    }
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("sent");
  });

  it("an unexpected handling error is answered 500, so Resend retries; the retry succeeds", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { log, resendId } = await newLog();
    failNext.apply = true;

    const res = await POST(signedRequest(emailEvent("email.delivered", resendId)));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Webhook handling failed" });
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("sent");

    expect((await POST(signedRequest(emailEvent("email.delivered", resendId)))).status).toBe(200);
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("delivered");
  });
});
