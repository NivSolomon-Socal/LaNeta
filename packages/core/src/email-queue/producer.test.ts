import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { closeSharedRedisClient } from "@laneta/redis";
import type { JobsOptions } from "bullmq";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailSender, OutgoingEmail } from "../email/sender";
import { createUserFromClerk } from "../users";
import { DEFAULT_EMAIL_JOB_OPTIONS, type EmailJobData, type EmailJobItem } from "./jobs";
import {
  closeEmailQueue,
  EmailQueueUnavailableError,
  enqueueEmail,
  enqueueEmailBulk,
  getEmailQueueCounts,
  onEmailsQueued,
  setDirectSendDeps,
  setEmailQueue,
  type EmailQueueLike,
} from "./producer";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];

/** In-memory stand-in for a BullMQ Queue. */
function fakeQueue() {
  const added: { name: string; data: EmailJobData; opts?: JobsOptions }[] = [];
  let next = 0;
  const queue: EmailQueueLike & { closed: boolean } = {
    closed: false,
    async add(name, data, opts) {
      added.push({ name, data, opts });
      return { id: String(++next) };
    },
    async addBulk(jobs) {
      added.push(...jobs);
      return jobs.map(() => ({ id: String(++next) }));
    },
    async close() {
      queue.closed = true;
    },
  };
  return { queue, added };
}

const item = (n = 1): EmailJobItem => ({ emailLogId: `log_${n}`, to: `u${n}@example.com`, subject: `S${n}`, html: `<p>${n}</p>` });

beforeEach(() => {
  // Never let a developer's REDIS_URL leak into these tests.
  vi.stubEnv("REDIS_URL", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setEmailQueue(undefined);
  setDirectSendDeps({});
  await closeEmailQueue();
  // The shared client is created from REDIS_URL once per process; start each test fresh.
  await closeSharedRedisClient();
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("defaults", () => {
  it("matches laneta-server's queue: 3 attempts, exponential backoff from 5 s, keep 7 / 30 days", () => {
    expect(DEFAULT_EMAIL_JOB_OPTIONS).toEqual({
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: { age: 604800 },
      removeOnFail: { age: 2592000 },
    });
  });
  // createEmailQueue applying them to real jobs is checked end to end in apps/worker/src/email-worker.test.ts.
});

describe("with a queue", () => {
  it("enqueueEmail adds a send-email job with the caller's per-job options", async () => {
    const { queue, added } = fakeQueue();
    setEmailQueue(queue);

    const result = await enqueueEmail(item(), { delay: 1_000 });

    expect(result).toEqual({ queued: true, jobId: "1" });
    expect(added).toEqual([{ name: "send-email", data: item(), opts: { delay: 1_000 } }]);
  });

  it("enqueues batch jobs as they are", async () => {
    const { queue, added } = fakeQueue();
    setEmailQueue(queue);

    await enqueueEmail({ batch: [item(1), item(2)] });

    expect(added[0]!.data).toEqual({ batch: [item(1), item(2)] });
  });

  it("enqueueEmailBulk adds every job in one call, default name send-email", async () => {
    const { queue, added } = fakeQueue();
    setEmailQueue(queue);

    const results = await enqueueEmailBulk([{ data: item(1) }, { data: item(2), opts: { priority: 1 }, name: "campaign-step" }]);

    expect(results).toEqual([
      { queued: true, jobId: "1" },
      { queued: true, jobId: "2" },
    ]);
    expect(added).toEqual([
      { name: "send-email", data: item(1), opts: {} },
      { name: "campaign-step", data: item(2), opts: { priority: 1 } },
    ]);
  });

  it("surfaces a failing add to the caller", async () => {
    const { queue } = fakeQueue();
    queue.add = async () => {
      throw new Error("Connection is closed.");
    };
    setEmailQueue(queue);

    await expect(enqueueEmail(item())).rejects.toThrow("Connection is closed.");
  });

  it("tells onEmailsQueued listeners the EmailLog ids of every queued email (single, batch, bulk)", async () => {
    const { queue } = fakeQueue();
    setEmailQueue(queue);
    const seen: string[][] = [];
    const stop = onEmailsQueued((ids) => seen.push(ids));
    await enqueueEmail(item(1));
    await enqueueEmail({ batch: [item(2), item(3)] });
    await enqueueEmailBulk([{ data: item(4) }, { data: item(5) }]);
    stop();
    await enqueueEmail(item(6));
    expect(seen).toEqual([[item(1).emailLogId], [item(2).emailLogId, item(3).emailLogId], [item(4).emailLogId, item(5).emailLogId]]);
  });

  it("a throwing listener doesn't fail the enqueue", async () => {
    const { queue } = fakeQueue();
    setEmailQueue(queue);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const stop = onEmailsQueued(() => {
      throw new Error("analytics down");
    });
    await expect(enqueueEmail(item())).resolves.toEqual({ queued: true, jobId: "1" });
    stop();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("closeEmailQueue closes it", async () => {
    const { queue } = fakeQueue();
    setEmailQueue(queue);
    await closeEmailQueue();
    expect(queue.closed).toBe(true);
  });
});

describe("Redis configured but unreachable", () => {
  it("throws EmailQueueUnavailableError instead of hanging or dropping the email", async () => {
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:1");
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(enqueueEmail(item())).rejects.toBeInstanceOf(EmailQueueUnavailableError);
    await expect(enqueueEmailBulk([{ data: item() }])).rejects.toBeInstanceOf(EmailQueueUnavailableError);
  }, 15_000);
});

describe("without REDIS_URL", () => {
  async function queuedLog(): Promise<EmailJobItem> {
    const clerkId = `user_test_${randomUUID()}`;
    createdClerkIds.push(clerkId);
    const { user } = await createUserFromClerk({ clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "https://img.example/a.png", signupMethod: "google" }, db);
    const log = await db.emailLog.create({ data: { userId: user.id, subject: "Hi", status: "queued" }, select: { id: true } });
    return { emailLogId: log.id, to: user.email, subject: "Hi", html: "<p>Hi</p>" };
  }

  function recordingSender(fail = false) {
    const sent: { email: OutgoingEmail; idempotencyKey?: string }[] = [];
    const sender: EmailSender = {
      async send(email, options) {
        sent.push({ email, idempotencyKey: options?.idempotencyKey });
        return fail ? { ok: false, error: "Invalid `to` field", statusCode: 422, retryable: false } : { ok: true, id: "re_direct" };
      },
    };
    return { sender, sent };
  }

  it("sends right away through the same processing, warning once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sender, sent } = recordingSender();
    setDirectSendDeps({ db, sender });
    const first = await queuedLog();
    const second = await queuedLog();

    expect(await enqueueEmail(first)).toEqual({ queued: false, result: { kind: "single", resendId: "re_direct" } });
    await enqueueEmailBulk([{ data: second }]);

    expect(sent.map((s) => s.idempotencyKey)).toEqual([`email:${first.emailLogId}`, `email:${second.emailLogId}`]);
    expect((await db.emailLog.findUniqueOrThrow({ where: { id: first.emailLogId } })).status).toBe("sent");
    expect((await db.emailLog.findUniqueOrThrow({ where: { id: second.emailLogId } })).status).toBe("sent");
    // First direct send in this file: warned once for both calls.
    expect(warn.mock.calls.filter(([m]) => String(m).includes("REDIS_URL is not set"))).toHaveLength(1);
  });

  it("returns a failed send instead of throwing, with the EmailLog marked failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    setDirectSendDeps({ db, sender: recordingSender(true).sender });
    const log = await queuedLog();

    expect(await enqueueEmail(log)).toEqual({ queued: false, result: null, error: "Invalid `to` field" });
    expect(await db.emailLog.findUniqueOrThrow({ where: { id: log.emailLogId } })).toMatchObject({ status: "failed", errorMessage: "Invalid `to` field" });
  });
});

describe("getEmailQueueCounts", () => {
  const base = { add: async () => ({}), addBulk: async () => [], close: async () => {} };

  it("is null without REDIS_URL (no queue)", async () => {
    expect(await getEmailQueueCounts()).toBeNull();
  });

  it("is null for a queue that can't count", async () => {
    setEmailQueue(base);
    expect(await getEmailQueueCounts()).toBeNull();
  });

  it("returns waiting, active, completed and failed", async () => {
    setEmailQueue({
      ...base,
      getWaitingCount: async () => 3,
      getActiveCount: async () => 1,
      getCompletedCount: async () => 40,
      getFailedCount: async () => 2,
    });
    expect(await getEmailQueueCounts()).toEqual({ waiting: 3, active: 1, completed: 40, failed: 2 });
  });
});
