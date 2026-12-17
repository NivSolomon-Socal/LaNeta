import { randomUUID } from "node:crypto";
import type { EmailSender, OutgoingEmail, SendResult } from "@laneta/core/email";
import { createEmailQueue, DEFAULT_EMAIL_JOB_OPTIONS, EmailRateLimitedError, enqueueEmail, setEmailQueue, type EmailJobItem } from "@laneta/core/email-queue";
import { createUserFromClerk } from "@laneta/core/users";
import { createPrismaClient, type PrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { createRedisClient, type RedisClient } from "@laneta/redis";
import type { Queue } from "bullmq";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { emailConsumer, isFinalAttempt } from "./email";
import { createQueueConsumers } from "./queues";
import { queueConsumers } from "./registry";

describe("isFinalAttempt", () => {
  it("is true when no attempts are left after this one", () => {
    expect(isFinalAttempt({ attemptsMade: 0, opts: { attempts: 3 } })).toBe(false);
    expect(isFinalAttempt({ attemptsMade: 1, opts: { attempts: 3 } })).toBe(false);
    expect(isFinalAttempt({ attemptsMade: 2, opts: { attempts: 3 } })).toBe(true);
    expect(isFinalAttempt({ attemptsMade: 0, opts: {} })).toBe(true);
  });
});

describe("registry", () => {
  it("runs the email consumer: 2 at a time, under Resend's per-team rate", () => {
    const email = queueConsumers.find((c) => c.queue === "email");
    expect(email).toMatchObject({ concurrency: 2 });
    expect(email?.rateLimitDelay).toBeTypeOf("function");
  });

  it("EMAIL_RATE_PER_SEC sets the rate (default 5 per second; fractions allowed)", () => {
    expect(emailConsumer({ env: {} }).limiter).toEqual({ max: 5, duration: 1_000 });
    expect(emailConsumer({ env: { EMAIL_RATE_PER_SEC: "2" } }).limiter).toEqual({ max: 2, duration: 1_000 });
    expect(emailConsumer({ env: { EMAIL_RATE_PER_SEC: "0.5" } }).limiter).toEqual({ max: 1, duration: 2_000 });
    expect(emailConsumer({ env: { EMAIL_RATE_PER_SEC: "fast" } }).limiter).toEqual({ max: 5, duration: 1_000 });
    expect(emailConsumer({ env: { EMAIL_RATE_PER_SEC: "-3" } }).limiter).toEqual({ max: 5, duration: 1_000 });
  });

  it("pauses the queue for the rate-limit error's retryAfterMs, nothing for other errors", () => {
    const { rateLimitDelay } = emailConsumer({ env: {} });
    expect(rateLimitDelay!(new EmailRateLimitedError("429", 2_000))).toBe(2_000);
    expect(rateLimitDelay!(new Error("boom"))).toBeNull();
  });
});

/**
 * enqueue → BullMQ (real Redis) → the worker's email consumer → EmailLog, with a fake
 * sender (no email leaves). Set TEST_REDIS_URL and the test database; skipped otherwise.
 */
const url = process.env.TEST_REDIS_URL;
const d = url ? describe : describe.skip;

d("email queue end to end", () => {
  const prefix = `test-email-${randomUUID()}`;
  const clerkId = `user_test_${randomUUID()}`;
  const sent: { email: OutgoingEmail; idempotencyKey?: string }[] = [];
  const batches: { emails: OutgoingEmail[]; idempotencyKey?: string }[] = [];
  /** Per subject: what Resend answers, attempt by attempt (default: success). */
  const script = new Map<string, SendResult[]>();
  const sender: EmailSender = {
    async send(email, options) {
      sent.push({ email, idempotencyKey: options?.idempotencyKey });
      return script.get(email.subject)?.shift() ?? { ok: true, id: `re_${sent.length}` };
    },
    async sendBatch(emails, options) {
      batches.push({ emails, idempotencyKey: options?.idempotencyKey });
      return { ok: true, ids: emails.map((_, i) => `re_batch_${i}`) };
    },
  };
  let db: PrismaClient;
  let queue: Queue;
  let producerRedis: RedisClient;
  let consumers: ReturnType<typeof createQueueConsumers>;
  let userId: string;

  beforeAll(async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    db = createPrismaClient(testDatabaseUrl());
    const { user } = await createUserFromClerk(
      { clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "https://img.example/a.png", signupMethod: "google" },
      db,
    );
    userId = user.id;
    producerRedis = createRedisClient(url as string, { name: "email-queue:test" });
    queue = createEmailQueue(producerRedis, { prefix });
    setEmailQueue(queue, producerRedis);
    // The real consumer, with a short rate-limit pause so the test stays fast.
    const consumer = emailConsumer({ db, sender });
    consumers = createQueueConsumers({
      consumers: [{ ...consumer, rateLimitDelay: (e) => (consumer.rateLimitDelay!(e) === null ? null : 300) }],
      connection: () => createRedisClient(url as string, { blocking: true }),
      prefix,
    });
    consumers.start();
  });

  afterAll(async () => {
    await consumers?.close(5_000);
    await queue?.obliterate({ force: true }).catch(() => {});
    setEmailQueue(undefined);
    await queue?.close();
    producerRedis?.disconnect();
    await db?.user.deleteMany({ where: { clerkId } });
    await db?.$disconnect();
    vi.restoreAllMocks();
  });

  async function queuedItem(subject: string): Promise<EmailJobItem> {
    const log = await db.emailLog.create({ data: { userId, subject, status: "queued" }, select: { id: true } });
    return { emailLogId: log.id, to: `${clerkId}@example.com`, subject, html: `<p>${subject}</p>` };
  }

  async function waitForStatus(id: string, status: "sent" | "failed") {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const log = await db.emailLog.findUniqueOrThrow({ where: { id } });
      if (log.status === status || Date.now() > deadline) return log;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  it("a queued single email is sent by the worker and its EmailLog marked sent", async () => {
    const item = await queuedItem("Single");

    const result = await enqueueEmail(item);
    expect(result.queued).toBe(true);

    const log = await waitForStatus(item.emailLogId, "sent");
    expect(log.status).toBe("sent");
    expect(log.resendMessageId).toMatch(/^re_/);
    expect(sent.find((s) => s.idempotencyKey === `email:${item.emailLogId}`)?.email.subject).toBe("Single");

    // The real queue applied laneta-server's defaults to the job.
    const job = await queue.getJob((result as { jobId: string }).jobId);
    expect(job?.name).toBe("send-email");
    expect(job?.opts).toMatchObject(DEFAULT_EMAIL_JOB_OPTIONS);
  });

  it("a queued batch goes out in one batch call", async () => {
    const items = [await queuedItem("Batch A"), await queuedItem("Batch B")];

    await enqueueEmail({ batch: items });

    const logs = await Promise.all(items.map((i) => waitForStatus(i.emailLogId, "sent")));
    expect(logs.map((l) => [l.status, l.resendMessageId])).toEqual([
      ["sent", "re_batch_0"],
      ["sent", "re_batch_1"],
    ]);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.emails.map((e) => e.subject)).toEqual(["Batch A", "Batch B"]);
  });

  it("a 5xx is retried; the EmailLog stays queued until an attempt succeeds", async () => {
    const item = await queuedItem("Retry");
    script.set("Retry", [{ ok: false, error: "Bad gateway", statusCode: 502, retryable: true }]);

    await enqueueEmail(item, { backoff: { type: "fixed", delay: 300 } });

    // After the failed first attempt the row is still queued, with the error.
    await vi.waitFor(async () => expect((await db.emailLog.findUniqueOrThrow({ where: { id: item.emailLogId } })).errorMessage).toBe("Bad gateway"), { timeout: 5_000 });
    expect((await db.emailLog.findUniqueOrThrow({ where: { id: item.emailLogId } })).status).toBe("queued");

    const log = await waitForStatus(item.emailLogId, "sent");
    expect(log).toMatchObject({ status: "sent", errorMessage: null });
    expect(sent.filter((s) => s.idempotencyKey === `email:${item.emailLogId}`)).toHaveLength(2);
  });

  it("the last failed attempt marks the EmailLog failed", async () => {
    const item = await queuedItem("Dead");
    const down = { ok: false as const, error: "Service unavailable", statusCode: 503, retryable: true };
    script.set("Dead", [down, down]);

    await enqueueEmail(item, { attempts: 2, backoff: { type: "fixed", delay: 100 } });

    const log = await waitForStatus(item.emailLogId, "failed");
    expect(log).toMatchObject({ status: "failed", errorMessage: "Service unavailable" });
    expect(sent.filter((s) => s.idempotencyKey === `email:${item.emailLogId}`)).toHaveLength(2);
  });

  it("a non-retryable refusal fails at once, without using the other attempts", async () => {
    const item = await queuedItem("Invalid");
    script.set("Invalid", [{ ok: false, error: "Invalid `to` field", statusCode: 422, retryable: false }]);

    await enqueueEmail(item);

    expect(await waitForStatus(item.emailLogId, "failed")).toMatchObject({ errorMessage: "Invalid `to` field" });
    await new Promise((r) => setTimeout(r, 300));
    expect(sent.filter((s) => s.idempotencyKey === `email:${item.emailLogId}`)).toHaveLength(1);
  });

  it("a Resend 429 rate limit pauses the queue, then sends without using an attempt", async () => {
    const item = await queuedItem("Throttled");
    script.set("Throttled", [{ ok: false, error: "Too many requests", statusCode: 429, retryable: true }]);

    // attempts: 1, so a counted failure would have been final.
    await enqueueEmail(item, { attempts: 1 });

    expect(await waitForStatus(item.emailLogId, "sent")).toMatchObject({ status: "sent", errorMessage: null });
    expect(consumers.status()[0]?.rateLimited).toBeGreaterThanOrEqual(1);
  });
});
