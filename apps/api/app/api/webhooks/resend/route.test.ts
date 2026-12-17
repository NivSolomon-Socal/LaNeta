import { randomBytes, randomUUID } from "node:crypto";
import { Webhook } from "svix";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";
import { DEDUP_IN_FLIGHT_SECONDS, MemoryDedupStore, setDedupStore } from "@/lib/webhook-dedup";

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

// The admin socket events the route emits (no Redis needed).
const emitted = vi.hoisted(() => [] as { event: string; data: Record<string, unknown> }[]);
vi.mock("@laneta/core/realtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@laneta/core/realtime")>()),
  emitToAdmins: (event: string, data: Record<string, unknown>) => {
    emitted.push({ event, data });
  },
}));

const { POST } = await import("./route");

// A real signing secret, so these tests exercise the actual Svix signature check.
const SECRET = `whsec_${randomBytes(24).toString("base64")}`;

function signedRequest(payload: object, secret = SECRET, id = `msg_${randomUUID()}`): Request {
  const body = JSON.stringify(payload);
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
    data: { userId: user.id, subject: "Hola", status: "sent", resendMessageId: resendId },
  });
  return { user, log, resendId };
}

function emailEvent(type: string, emailId: string, extra: Record<string, unknown> = {}) {
  return { type, created_at: "2026-12-07T10:00:00.000Z", data: { email_id: emailId, ...extra } };
}

let dedup: MemoryDedupStore;

beforeEach(() => {
  process.env.RESEND_WEBHOOK_SECRET = SECRET;
  vi.spyOn(console, "info").mockImplementation(() => {});
  dedup = new MemoryDedupStore();
  setDedupStore(dedup);
});
afterEach(async () => {
  setDedupStore(undefined);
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

describe("POST /api/webhooks/resend — campaign counters", () => {
  it("moves the campaign recipient forward and counts once; a late or repeated event changes nothing", async () => {
    const { user, log, resendId } = await newLog();
    const campaign = await testDb.campaign.create({
      data: { name: "c", subject: "s", html: "h", audienceType: "email_list", audienceConfig: { emails: [user.email] }, createdById: user.id, status: "sending" },
    });
    const step = await testDb.campaignStep.create({ data: { campaignId: campaign.id, ordinal: 1, subject: "s", html: "h", status: "sending", totalRecipients: 2 } });
    await testDb.emailLog.update({ where: { id: log.id }, data: { campaignId: campaign.id, campaignStepId: step.id } });
    const recipient = await testDb.campaignRecipient.create({
      data: { campaignId: campaign.id, campaignStepId: step.id, userId: user.id, email: user.email, status: "sent", emailLogId: log.id },
    });
    // a second recipient still queued, so the step stays open
    await testDb.campaignRecipient.create({ data: { campaignId: campaign.id, campaignStepId: step.id, email: `other-${randomUUID()}@example.com`, status: "queued" } });
    await testDb.campaignStep.update({ where: { id: step.id }, data: { sentCount: 1 } });

    expect((await POST(signedRequest(emailEvent("email.clicked", resendId)))).status).toBe(200); // the click came first
    expect((await POST(signedRequest(emailEvent("email.delivered", resendId)))).status).toBe(200);
    expect((await POST(signedRequest(emailEvent("email.opened", resendId)))).status).toBe(200);
    expect((await testDb.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).status).toBe("clicked");
    expect(await testDb.campaignStep.findUniqueOrThrow({ where: { id: step.id } })).toMatchObject({ sentCount: 1, deliveredCount: 1, openedCount: 1, clickedCount: 1 });
    expect(await testDb.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({ deliveredCount: 1, openedCount: 1, clickedCount: 1 });
    await testDb.campaign.delete({ where: { id: campaign.id } });
  });
});

describe("POST /api/webhooks/resend — campaign bounce reason and admin events", () => {
  it("a bounce puts Resend's reason on the recipient and tells the admin room", async () => {
    const { user, log, resendId } = await newLog();
    const campaign = await testDb.campaign.create({
      data: { name: "c", subject: "s", html: "h", audienceType: "email_list", audienceConfig: { emails: [user.email] }, createdById: user.id, status: "sending" },
    });
    const step = await testDb.campaignStep.create({ data: { campaignId: campaign.id, ordinal: 1, subject: "s", html: "h", status: "sending", totalRecipients: 1 } });
    await testDb.emailLog.update({ where: { id: log.id }, data: { campaignId: campaign.id, campaignStepId: step.id } });
    const recipient = await testDb.campaignRecipient.create({
      data: { campaignId: campaign.id, campaignStepId: step.id, userId: user.id, email: user.email, status: "sent", emailLogId: log.id },
    });
    emitted.length = 0;

    const bounce = { bounce: { type: "Transient", subType: "MailboxFull", message: "Mailbox full" } };
    expect((await POST(signedRequest(emailEvent("email.bounced", resendId, bounce)))).status).toBe(200);
    expect(await testDb.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).toMatchObject({ status: "bounced", errorMessage: "Transient: Mailbox full" });
    expect(emitted).toEqual([
      { event: "email:delivered", data: { emailLogId: log.id, type: "email.bounced", campaignId: campaign.id } },
      { event: "campaign:progress", data: { campaignId: campaign.id, emailLogId: log.id, type: "email.bounced" } },
    ]);
    await testDb.campaign.delete({ where: { id: campaign.id } });
  });

  it("a system email only tells the admin room it was delivered", async () => {
    const { log, resendId } = await newLog();
    emitted.length = 0;
    expect((await POST(signedRequest(emailEvent("email.delivered", resendId)))).status).toBe(200);
    expect(emitted).toEqual([{ event: "email:delivered", data: { emailLogId: log.id, type: "email.delivered", campaignId: null } }]);
  });
});

describe("POST /api/webhooks/resend — dedup by svix-id", () => {
  const suppressed = { alerts: false, sportsAlerts: false, oddsAlerts: false, weeklyDigest: false, promotions: false };

  it("a redelivery with the same svix-id is skipped: a repeated complaint doesn't turn preferences off again", async () => {
    const { user, resendId } = await newLog();
    const id = `msg_${randomUUID()}`;
    const payload = emailEvent("email.complained", resendId);

    expect(await (await POST(signedRequest(payload, SECRET, id))).json()).toEqual({ received: true });
    expect(await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject(suppressed);

    // The user turns their emails back on; the same delivery arrives again.
    await testDb.userPreferences.update({ where: { userId: user.id }, data: { alerts: true, promotions: true } });
    const res = await POST(signedRequest(payload, SECRET, id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, skipped: "duplicate" });
    expect(await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({ alerts: true, promotions: true });
  });

  it("a skipped delivery is remembered too", async () => {
    const id = `msg_${randomUUID()}`;
    const payload = emailEvent("email.delivered", `re_${randomUUID()}`);
    expect(await (await POST(signedRequest(payload, SECRET, id))).json()).toEqual({ received: true, skipped: "no matching log" });
    expect(await (await POST(signedRequest(payload, SECRET, id))).json()).toEqual({ received: true, skipped: "duplicate" });
  });

  it("a 500 releases the svix-id, so Resend's retry of the same delivery is handled", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { log, resendId } = await newLog();
    const id = `msg_${randomUUID()}`;
    const payload = emailEvent("email.delivered", resendId);
    failNext.apply = true;

    expect((await POST(signedRequest(payload, SECRET, id))).status).toBe(500);
    const retry = await POST(signedRequest(payload, SECRET, id));
    expect(await retry.json()).toEqual({ received: true });
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("delivered");
  });

  it("a delivery with a bad signature doesn't claim its svix-id", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { log, resendId } = await newLog();
    const id = `msg_${randomUUID()}`;
    const payload = emailEvent("email.delivered", resendId);

    expect((await POST(signedRequest(payload, `whsec_${randomBytes(24).toString("base64")}`, id))).status).toBe(400);
    expect(await (await POST(signedRequest(payload, SECRET, id))).json()).toEqual({ received: true });
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("delivered");
  });

  it("a repeat while the first attempt is still running answers 409 and writes nothing, so Resend retries later", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { log, resendId } = await newLog();
    const id = `msg_${randomUUID()}`;
    await dedup.claim(`webhook:svix:${id}`, DEDUP_IN_FLIGHT_SECONDS); // the first attempt, in progress

    const res = await POST(signedRequest(emailEvent("email.delivered", resendId), SECRET, id));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: "Delivery already being handled" });
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("sent");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("still being handled"));
  });

  it("an attempt that crashed mid-way doesn't lose the event: once its claim expires, the retry is handled", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { log, resendId } = await newLog();
    const id = `msg_${randomUUID()}`;
    const payload = emailEvent("email.delivered", resendId);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    await dedup.claim(`webhook:svix:${id}`, DEDUP_IN_FLIGHT_SECONDS); // claimed, then the process died

    expect((await POST(signedRequest(payload, SECRET, id))).status).toBe(409); // Resend's 5s retry
    clock.mockReturnValue(now + DEDUP_IN_FLIGHT_SECONDS * 1000 + 1); // its next retry, minutes later
    expect(await (await POST(signedRequest(payload, SECRET, id))).json()).toEqual({ received: true });
    expect((await testDb.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("delivered");
  });

  it("without a dedup store (no Redis) every delivery is handled", async () => {
    setDedupStore(null);
    const { resendId } = await newLog();
    const id = `msg_${randomUUID()}`;
    const payload = emailEvent("email.opened", resendId);
    expect(await (await POST(signedRequest(payload, SECRET, id))).json()).toEqual({ received: true });
    expect(await (await POST(signedRequest(payload, SECRET, id))).json()).toEqual({ received: true });
  });
});
