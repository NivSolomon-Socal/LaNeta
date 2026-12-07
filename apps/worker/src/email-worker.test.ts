import { randomUUID } from "node:crypto";
import type { EmailSender, OutgoingEmail } from "@laneta/core/email";
import {
  createEmailQueue,
  createProducerConnection,
  DEFAULT_EMAIL_JOB_OPTIONS,
  enqueueEmail,
  setEmailQueue,
  type EmailJobItem,
} from "@laneta/core/email-queue";
import { createUserFromClerk } from "@laneta/core/users";
import { createPrismaClient, type PrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import type { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEmailWorker } from "./email-worker";

/**
 * enqueue → BullMQ (real Redis) → worker → EmailLog, with a fake sender (no email leaves).
 * Set TEST_REDIS_URL (a private, throwaway Redis) and the test database; skipped otherwise.
 */
const url = process.env.TEST_REDIS_URL;
const d = url ? describe : describe.skip;

d("email queue end to end", () => {
  const prefix = `test-email-${randomUUID()}`;
  const clerkId = `user_test_${randomUUID()}`;
  const sent: { email: OutgoingEmail; idempotencyKey?: string }[] = [];
  const batches: { emails: OutgoingEmail[]; idempotencyKey?: string }[] = [];
  const sender: EmailSender = {
    async send(email, options) {
      sent.push({ email, idempotencyKey: options?.idempotencyKey });
      return { ok: true, id: `re_${sent.length}` };
    },
    async sendBatch(emails, options) {
      batches.push({ emails, idempotencyKey: options?.idempotencyKey });
      return { ok: true, ids: emails.map((_, i) => `re_batch_${i}`) };
    },
  };
  let db: PrismaClient;
  let queue: Queue;
  let producerRedis: Redis;
  let worker: ReturnType<typeof startEmailWorker>;
  let userId: string;

  beforeAll(async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    db = createPrismaClient(testDatabaseUrl());
    const { user } = await createUserFromClerk(
      { clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "https://img.example/a.png", signupMethod: "google" },
      db,
    );
    userId = user.id;
    producerRedis = createProducerConnection(url as string, "email-queue:test");
    queue = createEmailQueue(producerRedis, { prefix });
    setEmailQueue(queue, producerRedis);
    worker = startEmailWorker(url as string, { prefix, deps: { db, sender } });
  });

  afterAll(async () => {
    await worker?.close();
    await queue?.obliterate({ force: true }).catch(() => {});
    await queue?.close();
    await producerRedis?.quit();
    setEmailQueue(undefined);
    await db.user.deleteMany({ where: { clerkId } });
    await db.$disconnect();
    vi.restoreAllMocks();
  });

  async function queuedItem(subject: string): Promise<EmailJobItem> {
    const log = await db.emailLog.create({ data: { userId, subject, recipient: `${clerkId}@example.com`, status: "queued" }, select: { id: true } });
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
});
