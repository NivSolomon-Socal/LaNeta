import { Queue, type JobsOptions } from "bullmq";
import type { Redis } from "ioredis";
import { createProducerConnection, waitUntilReady } from "./connection";
import { DEFAULT_EMAIL_JOB_OPTIONS, EMAIL_JOB_NAME, EMAIL_QUEUE_NAME, type EmailJobData } from "./jobs";
import { processEmailJob, type ProcessEmailDeps, type ProcessEmailResult } from "./processor";

// Producer side of the `email` queue, ported from laneta-server services/email/emailQueue.js.
// Callable from any app (apps/api, apps/worker); apps/worker consumes the jobs.

/** The part of a BullMQ Queue the producer uses; tests pass a fake. */
export interface EmailQueueLike {
  add(name: string, data: EmailJobData, opts?: JobsOptions): Promise<{ id?: string }>;
  addBulk(jobs: { name: string; data: EmailJobData; opts?: JobsOptions }[]): Promise<{ id?: string }[]>;
  close(): Promise<void>;
}

export type EnqueueResult =
  | { queued: true; jobId: string | undefined }
  /** No REDIS_URL: sent right away. `result` is null when the send failed (see `error`; the EmailLog says `failed`). */
  | { queued: false; result: ProcessEmailResult | null; error?: string };

/** Redis is set up but unreachable: the email was not queued. */
export class EmailQueueUnavailableError extends Error {
  constructor(message = "Redis is unreachable; the email was not queued") {
    super(message);
    this.name = "EmailQueueUnavailableError";
  }
}

/** How long enqueueEmail waits for a Redis connection that is (re)connecting. */
const READY_TIMEOUT_MS = 3_000;

let queue: EmailQueueLike | undefined;
let connection: Redis | undefined;
let ownsConnection = false;
let directDeps: ProcessEmailDeps = {};
let warnedNoRedis = false;

/** A BullMQ Queue named `email` with laneta-server's default job options. */
export function createEmailQueue(redis: Redis, options: { prefix?: string } = {}): Queue<EmailJobData> {
  const created = new Queue<EmailJobData>(EMAIL_QUEUE_NAME, {
    connection: redis,
    defaultJobOptions: DEFAULT_EMAIL_JOB_OPTIONS,
    ...(options.prefix && { prefix: options.prefix }),
  });
  created.on("error", (error) => console.warn("[email-queue] queue error:", error.message));
  return created;
}

/**
 * Use this queue instead of one built from REDIS_URL (tests, or an app that manages
 * its own connection). Pass the queue's Redis connection to get the fail-fast check.
 * `undefined` resets to the default. The caller closes what it passes in.
 */
export function setEmailQueue(next: EmailQueueLike | undefined, redis?: Redis): void {
  queue = next;
  connection = redis;
  ownsConnection = false;
}

/** Sender and database used when there's no REDIS_URL and emails are sent right away (tests). */
export function setDirectSendDeps(deps: ProcessEmailDeps): void {
  directDeps = deps;
}

function currentQueue(): EmailQueueLike | undefined {
  if (queue) return queue;
  const url = process.env.REDIS_URL?.trim();
  if (!url) return undefined;
  connection = createProducerConnection(url);
  ownsConnection = true;
  queue = createEmailQueue(connection);
  return queue;
}

async function ensureConnected(): Promise<void> {
  if (connection && !(await waitUntilReady(connection, READY_TIMEOUT_MS))) throw new EmailQueueUnavailableError();
}

async function sendNow(data: EmailJobData): Promise<EnqueueResult> {
  if (!warnedNoRedis) {
    warnedNoRedis = true;
    console.warn("[email-queue] REDIS_URL is not set: sending queued emails right away (no retries, no delays)");
  }
  try {
    return { queued: false, result: await processEmailJob(data, directDeps) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[email-queue] direct send failed:", message);
    return { queued: false, result: null, error: message };
  }
}

/**
 * Queues one job (a single email or a batch) for apps/worker. `opts` overrides the
 * defaults per job (e.g. `delay`, `jobId` to deduplicate, `priority`).
 *
 * - No REDIS_URL (local runs): sends right away through the same processing code
 *   and logs a warning once; `opts` is ignored and send failures are returned, not thrown.
 * - Redis unreachable: throws (EmailQueueUnavailableError, or the Redis error) and
 *   nothing is queued, so the caller decides whether to retry or mark its EmailLog failed.
 */
export async function enqueueEmail(data: EmailJobData, opts: JobsOptions = {}): Promise<EnqueueResult> {
  const target = currentQueue();
  if (!target) return sendNow(data);
  await ensureConnected();
  const job = await target.add(EMAIL_JOB_NAME, data, opts);
  console.info(`[email-queue] queued job ${job.id}`);
  return { queued: true, jobId: job.id };
}

/** Queues several jobs in one round trip. Same no-Redis and Redis-down behaviour as enqueueEmail. */
export async function enqueueEmailBulk(jobs: { data: EmailJobData; opts?: JobsOptions; name?: string }[]): Promise<EnqueueResult[]> {
  const target = currentQueue();
  if (!target) {
    const results: EnqueueResult[] = [];
    for (const job of jobs) results.push(await sendNow(job.data));
    return results;
  }
  await ensureConnected();
  const added = await target.addBulk(jobs.map((job) => ({ name: job.name ?? EMAIL_JOB_NAME, data: job.data, opts: job.opts ?? {} })));
  console.info(`[email-queue] queued ${added.length} jobs`);
  return added.map((job) => ({ queued: true, jobId: job.id }));
}

/** Closes the queue and the connection it created (graceful shutdown, tests). */
export async function closeEmailQueue(): Promise<void> {
  const closing = queue;
  const redis = ownsConnection ? connection : undefined;
  queue = undefined;
  connection = undefined;
  ownsConnection = false;
  if (closing) await closing.close().catch((error: Error) => console.warn("[email-queue] close:", error.message));
  if (redis) await redis.quit().catch(() => redis.disconnect());
}
