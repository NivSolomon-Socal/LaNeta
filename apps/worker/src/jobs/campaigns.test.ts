import { randomUUID } from "node:crypto";
import {
  bullmqDispatcher,
  CAMPAIGN_EMAIL_QUEUE,
  createCampaignQueues,
  recipientJobId,
  sendStep,
  setCampaignDispatcher,
  type CampaignEmailJob,
} from "@laneta/core/campaigns";
import type { EmailSender, OutgoingEmail, SendResult } from "@laneta/core/email";
import { EmailRateLimitedError } from "@laneta/core/email-queue";
import { createUserFromClerk, deleteUserByClerkId } from "@laneta/core/users";
import { createPrismaClient, type PrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { createRedisClient, type RedisClient } from "@laneta/redis";
import { UnrecoverableError, Worker } from "bullmq";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  campaignEmailConsumer,
  campaignEmailRate,
  campaignStartConsumer,
  limiterFor,
  MAX_RATE_LIMIT_PAUSED_MS,
  processCampaignEmail,
} from "./campaigns";
import { createQueueConsumers } from "./queues";

describe("campaign email rate", () => {
  it("CAMPAIGN_EMAIL_RATE_PER_SEC, default 1; fractions become a longer window", () => {
    expect(campaignEmailRate({})).toBe(1);
    expect(campaignEmailRate({ CAMPAIGN_EMAIL_RATE_PER_SEC: "2" })).toBe(2);
    expect(campaignEmailRate({ CAMPAIGN_EMAIL_RATE_PER_SEC: "nope" })).toBe(1);
    expect(limiterFor(2)).toEqual({ max: 2, duration: 1_000 });
    expect(limiterFor(0.5)).toEqual({ max: 1, duration: 2_000 });
    expect(campaignEmailConsumer({ env: {} })).toMatchObject({ queue: "campaign-email", concurrency: 1, limiter: { max: 1, duration: 1_000 } });
  });
});

/**
 * Campaign delivery against the test database and a real Redis (BullMQ), with a fake
 * sender: no email leaves. Set TEST_REDIS_URL (and the test database); skipped otherwise.
 */
const url = process.env.TEST_REDIS_URL;
const d = url ? describe : describe.skip;

d("campaign delivery", () => {
  const token = `cmp${randomUUID().slice(0, 8)}`;
  const clerkIds: string[] = [];
  let db: PrismaClient;
  let adminId: string;

  async function makeUser(firstName: string) {
    const clerkId = `user_test_${randomUUID()}`;
    clerkIds.push(clerkId);
    const { user } = await createUserFromClerk({ clerkId, email: `${token}-${clerkId}@example.com`, firstName, lastName: "", imageUrl: "", signupMethod: "google" }, db);
    await db.userPreferences.update({ where: { userId: user.id }, data: { alerts: true, promotions: true } });
    return user;
  }

  async function makeCampaign(emails: string[]) {
    const campaign = await db.campaign.create({
      data: { name: `c-${token}`, subject: "s", html: "h", audienceType: "email_list", audienceConfig: { emails }, createdById: adminId },
    });
    const step = await db.campaignStep.create({
      data: { campaignId: campaign.id, ordinal: 1, subject: "Hola {{firstName}}", html: "<p>{{firstName}}</p>", status: "draft" },
    });
    return { campaign, step };
  }

  /** A queued recipient with its EmailLog and the job the fan-out would have queued. */
  async function queuedRecipient(status: "queued" | "failed" = "queued") {
    const user = await makeUser("Q");
    const { campaign, step } = await makeCampaign([user.email]);
    await db.campaignStep.update({ where: { id: step.id }, data: { status: "sending", totalRecipients: 1 } }); // the fan-out finished
    const log = await db.emailLog.create({ data: { userId: user.id, subject: "s", status: "queued", campaignId: campaign.id, campaignStepId: step.id } });
    const recipient = await db.campaignRecipient.create({
      data: { campaignId: campaign.id, campaignStepId: step.id, userId: user.id, email: user.email, status, emailLogId: log.id },
    });
    const job: CampaignEmailJob = {
      emailLogId: log.id, campaignId: campaign.id, campaignStepId: step.id, campaignRecipientId: recipient.id,
      to: user.email, from: "x@lanetamailer.com", subject: "s", html: "h", headers: {}, tags: [],
    };
    return { job, recipient, log, step };
  }

  beforeAll(async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
    db = createPrismaClient(testDatabaseUrl());
    adminId = (await makeUser("Admin")).id;
  });

  afterAll(async () => {
    setCampaignDispatcher();
    const users = await db.user.findMany({ where: { clerkId: { in: clerkIds } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    await db.auditLog.deleteMany({ where: { adminId: { in: ids } } });
    await db.campaign.deleteMany({ where: { createdById: { in: ids } } });
    await db.emailLog.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  it("send -> fan-out -> one email per recipient -> results: the step and campaign end sent", async () => {
    const prefix = `test-campaign-${randomUUID()}`;
    const ana = await makeUser("Ana");
    const beto = await makeUser("Beto");
    const { campaign, step } = await makeCampaign([ana.email, beto.email]);

    const sent: { email: OutgoingEmail; idempotencyKey?: string }[] = [];
    const sender: EmailSender = {
      async send(email, options) {
        sent.push({ email, idempotencyKey: options?.idempotencyKey });
        return { ok: true, id: `re_${sent.length}` };
      },
    };
    const redis: RedisClient = createRedisClient(url as string, { name: "campaign:test" });
    const queues = createCampaignQueues(redis, { prefix });
    setCampaignDispatcher(bullmqDispatcher(() => ({ redis, ...queues })));
    const consumers = createQueueConsumers({
      consumers: [campaignStartConsumer(), campaignEmailConsumer({ db, sender, env: { CAMPAIGN_EMAIL_RATE_PER_SEC: "50" } })],
      connection: () => createRedisClient(url as string, { blocking: true }),
      prefix,
      log: { info: () => {}, warn: () => {}, error: () => {} },
    });
    consumers.start();
    try {
      const result = await sendStep(step.id, { actor: { adminId, ipAddress: null }, action: "campaign.send", targetId: campaign.id, targetType: "Campaign", details: (r) => r }, db);
      expect(result).toEqual({ status: "ok", audience: 2 });

      await vi.waitFor(async () => expect((await db.campaignStep.findUniqueOrThrow({ where: { id: step.id } })).status).toBe("sent"), { timeout: 15_000, interval: 200 });
      expect(sent.map((s) => s.email.subject).sort()).toEqual(["Hola Ana", "Hola Beto"]);
      const logs = await db.emailLog.findMany({ where: { campaignStepId: step.id } });
      expect(logs.map((l) => l.status)).toEqual(["sent", "sent"]);
      expect(sent.map((s) => s.idempotencyKey).sort()).toEqual(logs.map((l) => `email:${l.id}`).sort());
      expect(sent[0]!.email.headers).toHaveProperty("List-Unsubscribe-Post", "List-Unsubscribe=One-Click");
      expect(await db.campaignStep.findUniqueOrThrow({ where: { id: step.id } })).toMatchObject({ totalRecipients: 2, queuedCount: 2, sentCount: 2 });
      expect((await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe("sent");
    } finally {
      await consumers.close(5_000);
      await Promise.allSettled([queues.start.obliterate({ force: true }), queues.email.obliterate({ force: true })]);
      await queues.start.close();
      await queues.email.close();
      redis.disconnect();
      setCampaignDispatcher();
    }
  });

  it("skips a recipient that was canceled after its job was queued; its EmailLog fails", async () => {
    const { job, log } = await queuedRecipient("failed");
    const sender: EmailSender = { send: vi.fn() };
    expect(await processCampaignEmail({ data: job, id: "1", attemptsMade: 0, opts: { attempts: 3 } }, { db, sender })).toEqual({ kind: "skipped", reason: "recipient is failed" });
    expect(sender.send).not.toHaveBeenCalled();
    expect((await db.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("failed");
  });

  it("a Resend 429 pauses without using an attempt, until the pauses add up to MAX_RATE_LIMIT_PAUSED_MS; then the email fails", async () => {
    const limited: SendResult = { ok: false, error: "Too many requests", retryable: true, statusCode: 429 };
    const sender: EmailSender = { send: async () => limited };
    const first = await queuedRecipient();
    const updateData = vi.fn(async () => {});
    await expect(processCampaignEmail({ data: first.job, id: "1", attemptsMade: 0, opts: { attempts: 3 }, updateData }, { db, sender })).rejects.toBeInstanceOf(EmailRateLimitedError);
    const pause = new EmailRateLimitedError("x").retryAfterMs; // this pause's length
    expect(updateData).toHaveBeenCalledWith({ ...first.job, rateLimitPausedMs: pause });
    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: first.recipient.id } })).status).toBe("queued");

    // A pause that brings the total exactly to the budget still pauses; going over fails.
    const under = await queuedRecipient();
    const updateUnder = vi.fn(async () => {});
    const fits = { ...under.job, rateLimitPausedMs: MAX_RATE_LIMIT_PAUSED_MS - pause };
    await expect(processCampaignEmail({ data: fits, id: "4", attemptsMade: 0, opts: { attempts: 3 }, updateData: updateUnder }, { db, sender })).rejects.toBeInstanceOf(EmailRateLimitedError);
    expect(updateUnder).toHaveBeenCalledWith({ ...fits, rateLimitPausedMs: MAX_RATE_LIMIT_PAUSED_MS });

    const last = await queuedRecipient();
    const job = { ...last.job, rateLimitPausedMs: MAX_RATE_LIMIT_PAUSED_MS };
    await expect(processCampaignEmail({ data: job, id: "2", attemptsMade: 0, opts: { attempts: 3 } }, { db, sender })).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: last.recipient.id } })).status).toBe("failed");
    expect((await db.emailLog.findUniqueOrThrow({ where: { id: last.log.id } })).status).toBe("failed");
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: last.step.id } })).status).toBe("failed");
  });

  it("a permanent Resend error fails the recipient at once (no retry)", async () => {
    const sender: EmailSender = { send: async () => ({ ok: false, error: "Invalid `to` field", statusCode: 422 }) };
    const { job, recipient } = await queuedRecipient();
    await expect(processCampaignEmail({ data: job, id: "3", attemptsMade: 0, opts: { attempts: 3 } }, { db, sender })).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).toMatchObject({ status: "failed", errorMessage: "Invalid `to` field" });
  });

  it("a 5xx is retried: the recipient stays queued until the last attempt", async () => {
    const sender: EmailSender = { send: async () => ({ ok: false, error: "Internal error", retryable: true, statusCode: 500 }) };
    const { job, recipient } = await queuedRecipient();
    await expect(processCampaignEmail({ data: job, id: "4", attemptsMade: 0, opts: { attempts: 3 } }, { db, sender })).rejects.toThrow("Internal error");
    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).status).toBe("queued");
    await expect(processCampaignEmail({ data: job, id: "4", attemptsMade: 2, opts: { attempts: 3 } }, { db, sender })).rejects.toThrow("Internal error");
    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).status).toBe("failed");
  });

  it("a user who opted out after the fan-out is not emailed: the recipient fails and the step can finish", async () => {
    const { job, recipient, log, step } = await queuedRecipient();
    await db.userPreferences.update({ where: { userId: recipient.userId! }, data: { promotions: false } });
    const sender: EmailSender = { send: vi.fn() };
    expect(await processCampaignEmail({ data: job, id: "5", attemptsMade: 0, opts: { attempts: 3 } }, { db, sender })).toEqual({ kind: "skipped", reason: "opted out" });
    expect(sender.send).not.toHaveBeenCalled();
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).toMatchObject({ status: "failed", errorMessage: "Not sent: opted out" });
    expect((await db.emailLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("failed");
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: step.id } })).status).toBe("failed");
  });

  it("a user who deleted their account after the fan-out: their EmailLog is gone, yet the recipient fails and the step ends", async () => {
    const { job, recipient, step } = await queuedRecipient();
    const { clerkId } = await db.user.findUniqueOrThrow({ where: { id: recipient.userId! }, select: { clerkId: true } });
    await deleteUserByClerkId(clerkId, db); // deletes their EmailLogs: the recipient's emailLogId becomes null
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).toMatchObject({ status: "queued", emailLogId: null });

    const sender: EmailSender = { send: vi.fn() };
    expect(await processCampaignEmail({ data: job, id: "6", attemptsMade: 0, opts: { attempts: 3 } }, { db, sender })).toEqual({ kind: "skipped", reason: "opted out" });
    expect(sender.send).not.toHaveBeenCalled();
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).toMatchObject({ status: "failed", errorMessage: "Not sent: opted out" });
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: step.id } })).status).toBe("failed");
  });

  it("an error on the last attempt (not from Resend) fails the email, so the step doesn't stay sending", async () => {
    const { job, recipient } = await queuedRecipient();
    const sender: EmailSender = { send: vi.fn() };
    const spy = vi.spyOn(db.campaignRecipient, "findUnique").mockRejectedValueOnce(new Error("db hiccup"));
    try {
      await expect(processCampaignEmail({ data: job, id: "6", attemptsMade: 0, opts: { attempts: 3 } }, { db, sender })).rejects.toThrow("db hiccup");
      expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).status).toBe("queued"); // will be retried
      spy.mockRejectedValueOnce(new Error("db hiccup"));
      await expect(processCampaignEmail({ data: job, id: "6", attemptsMade: 2, opts: { attempts: 3 } }, { db, sender })).rejects.toThrow("db hiccup");
    } finally {
      spy.mockRestore();
    }
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).toMatchObject({ status: "failed", errorMessage: "Failed after 3 attempts: db hiccup" });
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("recovery re-queues a recipient whose job BullMQ kept as failed (a no-op while the job is still waiting)", async () => {
    const prefix = `test-campaign-${randomUUID()}`;
    const redis: RedisClient = createRedisClient(url as string, { name: "campaign:test" });
    const queues = createCampaignQueues(redis, { prefix });
    const dispatcher = bullmqDispatcher(() => ({ redis, ...queues }));
    const { job } = await queuedRecipient();
    const failing = new Worker(CAMPAIGN_EMAIL_QUEUE, async () => { throw new UnrecoverableError("stalled twice"); }, { connection: createRedisClient(url as string, { blocking: true }), prefix });
    try {
      await dispatcher.enqueueRecipients([job]);
      await vi.waitFor(async () => expect(await (await queues.email.getJob(recipientJobId(job.campaignRecipientId)))!.getState()).toBe("failed"), { timeout: 10_000, interval: 100 });
      await failing.close();

      await dispatcher.enqueueRecipients([job]); // same job id: BullMQ ignores it while the failed job is kept
      expect(await (await queues.email.getJob(recipientJobId(job.campaignRecipientId)))!.getState()).toBe("failed");
      await dispatcher.requeueRecipients([job]);
      expect(await (await queues.email.getJob(recipientJobId(job.campaignRecipientId)))!.getState()).toBe("waiting");
      await dispatcher.requeueRecipients([job]); // still waiting: left alone
      expect(await queues.email.getJobCounts("waiting", "failed")).toMatchObject({ waiting: 1, failed: 0 });
    } finally {
      await failing.close();
      await Promise.allSettled([queues.start.obliterate({ force: true }), queues.email.obliterate({ force: true })]);
      await queues.start.close();
      await queues.email.close();
      redis.disconnect();
    }
  });
});
