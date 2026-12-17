import { createHash } from "node:crypto";
import { prisma, type PrismaClient } from "@laneta/db";
import { UnrecoverableError } from "bullmq";
import { getEmailConfig } from "../email/config";
import { resendSender, type EmailSender, type OutgoingEmail, type SendFailure } from "../email/sender";
import { EmailSendError } from "../email/service";
import { isBatchEmailJob, type EmailJobData, type EmailJobItem } from "./jobs";

// What the `email` queue's worker does with a job, rewritten from laneta-server
// services/email/emailWorker.js. Lives here (not in apps/worker) so it can be tested
// with a fake sender, and so the no-Redis fallback of enqueueEmail runs the same code.
//
// EmailLog writes follow the welcome email's rule: each one applies only while the row
// is still `queued`, because the Resend webhook may already have moved it forward
// (sent → delivered …) and a status never goes backwards. So a failed attempt that
// BullMQ will retry only records `errorMessage`; the row turns `failed` on the last
// attempt (laneta-server marked it failed on every attempt).

export interface CampaignResult {
  emailLogId: string;
  campaignId: string;
  status: "sent" | "failed";
  errorMessage: string | null;
}

export interface ProcessEmailDeps {
  db?: PrismaClient;
  /** Default: Resend (needs RESEND_API_KEY). */
  sender?: EmailSender;
  /**
   * False while BullMQ still has attempts left for this job: a failure then keeps the
   * EmailLog `queued` (with the error) instead of `failed`. Default true (direct sends).
   */
  finalAttempt?: boolean;
  /**
   * Called once per campaign email with its outcome: when it is sent, or when it has
   * failed for good. Errors are logged, never thrown.
   * TODO(campaigns): wire laneta-server's campaignService.recordRecipientResult here when campaigns are ported.
   */
  onCampaignResult?: (result: CampaignResult) => Promise<void>;
  /** For log lines. */
  jobId?: string;
  /** Waits `ms` (default setTimeout); tests pass a fake so they don't wait for real. */
  sleep?: (ms: number) => Promise<void>;
}

export type ProcessEmailResult =
  | { kind: "single"; resendId: string }
  | { kind: "batch"; fallback: false; total: number; resendIds: (string | null)[] }
  | { kind: "batch"; fallback: true; total: number; sentCount: number };

/** Pause after a 429 when Resend sent no usable `retry-after`: its limit is per second. */
export const DEFAULT_RATE_LIMIT_PAUSE_MS = 1_000;
/** Bounds on the pause, whatever `retry-after` says. */
export const MIN_RATE_LIMIT_PAUSE_MS = 1_000;
export const MAX_RATE_LIMIT_PAUSE_MS = 60_000;
/** Tries per email in the one-by-one fallback when Resend rate-limits it (first try included). */
export const FALLBACK_RATE_LIMIT_TRIES = 4;

/** How long to wait after a 429: Resend's `retry-after`, else 1 s, kept within 1–60 s. */
export function rateLimitPauseMs(failure: Pick<SendFailure, "retryAfterMs">): number {
  const ms = failure.retryAfterMs ?? DEFAULT_RATE_LIMIT_PAUSE_MS;
  return Math.min(MAX_RATE_LIMIT_PAUSE_MS, Math.max(MIN_RATE_LIMIT_PAUSE_MS, ms));
}

/**
 * Resend answered 429 rate_limit_exceeded. The worker pauses the whole queue for
 * `retryAfterMs` (Resend's `retry-after`, see rateLimitPauseMs) and retries the job then,
 * without counting an attempt.
 * (A 429 quota error is not retryable and fails the email like any other refusal:
 * Resend doesn't lift it until the day or month ends.)
 */
export class EmailRateLimitedError extends Error {
  readonly retryAfterMs: number;
  constructor(message: string, retryAfterMs: number = DEFAULT_RATE_LIMIT_PAUSE_MS) {
    super(message);
    this.name = "EmailRateLimitedError";
    this.retryAfterMs = retryAfterMs;
  }
}

const isRateLimited = (failure: SendFailure) => failure.statusCode === 429 && failure.retryable === true;
const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Batch idempotency key from the sorted EmailLog ids; hashed when longer than
 * Resend's 256-character limit. Same as laneta-server.
 */
export function buildBatchIdempotencyKey(emailLogIds: string[]): string {
  const joined = `batch:${[...emailLogIds].sort().join(",")}`;
  if (joined.length <= 256) return joined;
  return `batch:${createHash("sha256").update(joined).digest("hex")}`;
}

/**
 * Processes one job: a single email, or a batch.
 *
 * Single: sends with idempotency key `email:<emailLogId>` and marks the EmailLog `sent`
 * (with the Resend id). On a failure it throws, so BullMQ decides what's next:
 * - EmailRateLimitedError for Resend's 429 rate limit (queue paused, attempt not counted);
 * - UnrecoverableError (no retry, EmailLog `failed`) when Resend's error isn't retryable
 *   (invalid address, bad key, quota…);
 * - EmailSendError or the thrown error otherwise (network, timeout, 5xx), retried.
 *
 * Batch: one Resend batch call.
 * - 429 rate limit: EmailRateLimitedError (queue paused, attempt not counted).
 * - Resend refused the batch for good (4xx, e.g. one invalid address): each email is
 *   sent on its own and marked sent or failed, so the good ones still go out.
 * - The call threw (network, timeout) or Resend answered a retryable error (5xx): Resend
 *   may or may not have accepted it, so the job throws and BullMQ retries the same batch
 *   with the same idempotency key (Resend dedups it). Sending one by one here could send
 *   every email twice. Like a single email, the rows stay `queued` (with the error) until
 *   the last attempt, which marks them `failed`.
 * Individual failures in the one-by-one fallback never throw, like laneta-server. A rate-limit
 * 429 there waits Resend's `retry-after` and tries the same email again (FALLBACK_RATE_LIMIT_TRIES
 * in all) before it counts as failed.
 */
export async function processEmailJob(data: EmailJobData, deps: ProcessEmailDeps = {}): Promise<ProcessEmailResult> {
  return isBatchEmailJob(data) ? processBatch(data.batch, deps) : processSingle(data, deps);
}

function toOutgoing(item: EmailJobItem): OutgoingEmail {
  const { from, replyTo } = getEmailConfig();
  return {
    from,
    to: item.to,
    replyTo,
    subject: item.subject,
    html: item.html,
    tags: item.tags ?? [],
    headers: { ...item.headers },
  };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)) || "Unknown error";

async function processSingle(item: EmailJobItem, deps: ProcessEmailDeps): Promise<ProcessEmailResult> {
  const sender = deps.sender ?? resendSender();
  const final = deps.finalAttempt ?? true;
  let result;
  try {
    result = await sender.send(toOutgoing(item), { idempotencyKey: `email:${item.emailLogId}` });
  } catch (error) {
    // Network error, missing API key...: record it and let BullMQ retry.
    await recordFailure(item, errorText(error), final, deps);
    throw error;
  }

  if (!result.ok) {
    const message = result.error || "Resend API error";
    console.error(`[email-queue] job ${deps.jobId ?? "-"}: Resend refused email ${item.emailLogId} (status ${result.statusCode ?? "-"}): ${message}`);
    if (isRateLimited(result)) {
      await recordFailure(item, message, false, deps);
      throw new EmailRateLimitedError(message, rateLimitPauseMs(result));
    }
    if (!result.retryable) {
      await recordFailure(item, message, true, deps);
      throw new UnrecoverableError(message);
    }
    await recordFailure(item, message, final, deps);
    throw new EmailSendError(message);
  }

  await markSent(item, result.id, deps);
  console.info(`[email-queue] sent email ${item.emailLogId} (resend ${result.id})`);
  return { kind: "single", resendId: result.id };
}

async function processBatch(batch: EmailJobItem[], deps: ProcessEmailDeps): Promise<ProcessEmailResult> {
  const sender = deps.sender ?? resendSender();
  if (!sender.sendBatch) return fallbackIndividualSends(batch, sender, deps);

  let result;
  try {
    result = await sender.sendBatch(batch.map(toOutgoing), {
      idempotencyKey: buildBatchIdempotencyKey(batch.map((item) => item.emailLogId)),
    });
  } catch (error) {
    console.error(`[email-queue] job ${deps.jobId ?? "-"}: batch of ${batch.length} threw:`, errorText(error));
    await recordBatchFailure(batch, errorText(error), deps);
    throw error;
  }

  if (!result.ok) {
    if (isRateLimited(result)) throw new EmailRateLimitedError(result.error, rateLimitPauseMs(result));
    if (result.retryable) {
      console.error(`[email-queue] job ${deps.jobId ?? "-"}: batch of ${batch.length} failed (status ${result.statusCode ?? "-"}): ${result.error}`);
      await recordBatchFailure(batch, result.error || "Resend API error", deps);
      throw new EmailSendError(result.error || "Resend API error");
    }
    console.error(`[email-queue] job ${deps.jobId ?? "-"}: batch of ${batch.length} refused (status ${result.statusCode ?? "-"}): ${result.error}; sending one by one`);
    return fallbackIndividualSends(batch, sender, deps);
  }

  for (const [i, item] of batch.entries()) await markSent(item, result.ids[i] ?? null, deps);
  console.info(`[email-queue] sent a batch of ${batch.length} emails in one call`);
  return { kind: "batch", fallback: false, total: batch.length, resendIds: result.ids };
}

/** A batch attempt that will be retried: keeps the rows `queued` with the error, `failed` on the last attempt. */
async function recordBatchFailure(batch: EmailJobItem[], message: string, deps: ProcessEmailDeps): Promise<void> {
  const final = deps.finalAttempt ?? true;
  for (const item of batch) await recordFailure(item, message, final, deps);
}

/**
 * Each email once; a failure here is final for that email (the job itself succeeds).
 * These calls run inside one job, so the queue's limiter doesn't pace them: a rate-limit 429
 * waits Resend's `retry-after` and retries that email, up to FALLBACK_RATE_LIMIT_TRIES tries.
 */
async function fallbackIndividualSends(batch: EmailJobItem[], sender: EmailSender, deps: ProcessEmailDeps): Promise<ProcessEmailResult> {
  const sleep = deps.sleep ?? sleepFor;
  let sentCount = 0;
  for (const item of batch) {
    try {
      const outgoing = toOutgoing(item);
      const options = { idempotencyKey: `email:${item.emailLogId}` };
      let result = await sender.send(outgoing, options);
      for (let tries = 1; !result.ok && isRateLimited(result) && tries < FALLBACK_RATE_LIMIT_TRIES; tries++) {
        await sleep(rateLimitPauseMs(result));
        result = await sender.send(outgoing, options);
      }
      if (!result.ok) {
        await recordFailure(item, result.error || "Resend API error", true, deps);
        continue;
      }
      await markSent(item, result.id, deps);
      sentCount++;
    } catch (error) {
      await recordFailure(item, errorText(error), true, deps);
    }
  }
  console.info(`[email-queue] fallback: sent ${sentCount}/${batch.length} emails one by one`);
  return { kind: "batch", fallback: true, total: batch.length, sentCount };
}

// EmailLog updates never throw: a missing row or a DB hiccup must not turn a sent email into a retry.

async function markSent(item: EmailJobItem, resendId: string | null, deps: ProcessEmailDeps): Promise<void> {
  const db = deps.db ?? prisma;
  try {
    const { count } = await db.emailLog.updateMany({
      where: { id: item.emailLogId, status: "queued" },
      data: { status: "sent", resendMessageId: resendId, sentAt: new Date(), errorMessage: null },
    });
    if (count === 0) {
      // The webhook got here first (or the row is gone): keep its status, fill in only what it didn't set.
      if (resendId) await db.emailLog.updateMany({ where: { id: item.emailLogId, resendMessageId: null }, data: { resendMessageId: resendId } });
      await db.emailLog.updateMany({ where: { id: item.emailLogId, sentAt: null }, data: { sentAt: new Date() } });
    }
  } catch (error) {
    console.error(`[email-queue] could not mark EmailLog ${item.emailLogId} sent:`, errorText(error));
  }
  await recordCampaignResult(item, "sent", null, deps);
}

async function recordFailure(item: EmailJobItem, errorMessage: string, final: boolean, deps: ProcessEmailDeps): Promise<void> {
  const db = deps.db ?? prisma;
  try {
    await db.emailLog.updateMany({
      where: { id: item.emailLogId, status: "queued" },
      data: final ? { status: "failed", errorMessage } : { errorMessage },
    });
  } catch (error) {
    console.error(`[email-queue] could not record the failure of EmailLog ${item.emailLogId}:`, errorText(error));
  }
  if (final) await recordCampaignResult(item, "failed", errorMessage, deps);
}

async function recordCampaignResult(item: EmailJobItem, status: CampaignResult["status"], errorMessage: string | null, deps: ProcessEmailDeps): Promise<void> {
  if (!item.campaignId || !deps.onCampaignResult) return;
  try {
    await deps.onCampaignResult({ emailLogId: item.emailLogId, campaignId: item.campaignId, status, errorMessage });
  } catch (error) {
    console.error(`[email-queue] campaign hook failed for EmailLog ${item.emailLogId}:`, errorText(error));
  }
}
