import { getSharedRedisClient, waitForRedis, type RedisClient } from "@laneta/redis";
import { Queue, type JobsOptions } from "bullmq";
import { DEFAULT_EMAIL_JOB_OPTIONS, EMAIL_JOB_NAME, EMAIL_QUEUE_NAME, isBatchEmailJob, type EmailJobData } from "./jobs";
import { processEmailJob, type ProcessEmailDeps, type ProcessEmailResult } from "./processor";

// Producer side of the `email` queue, ported from laneta-server services/email/emailQueue.js.
// Callable from any app (apps/api, apps/worker); apps/worker consumes the jobs.
// Uses the shared fail-fast `@laneta/redis` client, so a Redis outage surfaces to the
// caller within seconds instead of the request hanging.

/** The part of a BullMQ Queue the producer uses; tests pass a fake. */
export interface EmailQueueLike {
  add(name: string, data: EmailJobData, opts?: JobsOptions): Promise<{ id?: string }>;
  addBulk(jobs: { name: string; data: EmailJobData; opts?: JobsOptions }[]): Promise<{ id?: string }[]>;
  close(): Promise<void>;
  /** Job counts (a BullMQ Queue has them; fakes may leave them out). */
  getWaitingCount?(): Promise<number>;
  getActiveCount?(): Promise<number>;
  getCompletedCount?(): Promise<number>;
  getFailedCount?(): Promise<number>;
}

export interface EmailQueueCounts {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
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
let connection: RedisClient | undefined;
let directDeps: ProcessEmailDeps = {};
let warnedNoRedis = false;
let queuedListeners: ((emailLogIds: string[]) => void)[] = [];

/**
 * Calls `listener` with the EmailLog ids of every job put on the queue (after BullMQ
 * accepted it; not for emails sent right away without Redis). For analytics
 * (PostHog email_queued). A listener that throws is logged and never fails the enqueue.
 * Returns a function that removes the listener.
 */
export function onEmailsQueued(listener: (emailLogIds: string[]) => void): () => void {
  queuedListeners.push(listener);
  return () => {
    queuedListeners = queuedListeners.filter((other) => other !== listener);
  };
}

function notifyQueued(jobs: EmailJobData[]): void {
  if (queuedListeners.length === 0) return;
  const ids = jobs.flatMap((data) => (isBatchEmailJob(data) ? data.batch : [data]).map((item) => item.emailLogId));
  for (const listener of queuedListeners) {
    try {
      listener(ids);
    } catch (error) {
      console.warn("[email-queue] queued listener failed:", (error as Error).message);
    }
  }
}

/** A BullMQ Queue named `email` with laneta-server's default job options. */
export function createEmailQueue(redis: RedisClient, options: { prefix?: string } = {}): Queue<EmailJobData> {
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
export function setEmailQueue(next: EmailQueueLike | undefined, redis?: RedisClient): void {
  queue = next;
  connection = redis;
}

/** Sender and database used when there's no REDIS_URL and emails are sent right away (tests). */
export function setDirectSendDeps(deps: ProcessEmailDeps): void {
  directDeps = deps;
}

function currentQueue(): EmailQueueLike | undefined {
  if (queue) return queue;
  const shared = getSharedRedisClient();
  if (!shared) return undefined;
  connection = shared;
  queue = createEmailQueue(shared);
  return queue;
}

async function ensureConnected(): Promise<void> {
  if (connection && !(await waitForRedis(connection, READY_TIMEOUT_MS))) throw new EmailQueueUnavailableError();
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
  notifyQueued([data]);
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
  notifyQueued(jobs.map((job) => job.data));
  return added.map((job) => ({ queued: true, jobId: job.id }));
}

/**
 * The `email` queue's job counts, for admin system health (laneta-server's
 * emailQueue block). null without REDIS_URL (no queue: emails are sent right
 * away) or when the queue can't count. Throws when Redis is unreachable.
 */
export async function getEmailQueueCounts(): Promise<EmailQueueCounts | null> {
  const target = currentQueue();
  if (!target?.getWaitingCount || !target.getActiveCount || !target.getCompletedCount || !target.getFailedCount) return null;
  await ensureConnected();
  const [waiting, active, completed, failed] = await Promise.all([
    target.getWaitingCount(),
    target.getActiveCount(),
    target.getCompletedCount(),
    target.getFailedCount(),
  ]);
  return { waiting, active, completed, failed };
}

/**
 * Closes the queue (graceful shutdown, tests). Not the Redis connection: that is the
 * shared one, closed by its app (`closeSharedRedisClient`), or the caller's own.
 */
export async function closeEmailQueue(): Promise<void> {
  const closing = queue;
  queue = undefined;
  connection = undefined;
  if (closing) await closing.close().catch((error: Error) => console.warn("[email-queue] close:", error.message));
}
