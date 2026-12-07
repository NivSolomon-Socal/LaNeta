import { createHash } from "node:crypto";
import { prisma, type PrismaClient } from "@laneta/db";
import { UnrecoverableError } from "bullmq";
import { getEmailConfig } from "../email/config";
import { resendSender, type EmailSender, type OutgoingEmail } from "../email/sender";
import { EmailSendError } from "../email/service";
import { isBatchEmailJob, type EmailJobData, type EmailJobItem } from "./jobs";

// What the `email` queue's worker does with a job, ported from laneta-server
// services/email/emailWorker.js. Lives here (not in apps/worker) so it can be tested
// with a fake sender, and so the no-Redis fallback of enqueueEmail runs the same code.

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
   * Called for each email with a campaignId once it is sent or failed (on every attempt, like
   * laneta-server, so a retried email can report failed then sent). Errors are logged, never thrown.
   * TODO(campaigns): wire laneta-server's campaignService.recordRecipientResult here when campaigns are ported.
   */
  onCampaignResult?: (result: CampaignResult) => Promise<void>;
  /** For log lines. */
  jobId?: string;
}

export type ProcessEmailResult =
  | { kind: "single"; resendId: string }
  | { kind: "batch"; fallback: false; total: number; resendIds: (string | null)[] }
  | { kind: "batch"; fallback: true; total: number; sentCount: number };

/** Resend answered 429. The worker pauses the whole queue and retries the job later (not counted as an attempt). */
export class EmailRateLimitedError extends Error {
  readonly retryAfterMs = 60_000;
  constructor(message: string) {
    super(message);
    this.name = "EmailRateLimitedError";
  }
}

/**
 * Worth another attempt? Network errors (no status), timeouts, conflicts, rate limits and 5xx are;
 * other 4xx (invalid address, bad API key, validation) would fail the same way again.
 * laneta-server retried everything 3 times.
 */
export function isRetryableStatus(statusCode: number | undefined): boolean {
  if (statusCode === undefined) return true;
  return statusCode === 408 || statusCode === 409 || statusCode === 429 || statusCode >= 500;
}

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
 * (with the Resend id) or `failed` (with the error text). On failure it throws, so
 * BullMQ retries: EmailRateLimitedError for 429, UnrecoverableError (no retry) for
 * other 4xx, EmailSendError or the original error otherwise. A later successful
 * attempt turns the row back to `sent`.
 *
 * Batch: one Resend batch call; if it fails (except 429, which throws
 * EmailRateLimitedError), each email is sent on its own and marked sent/failed.
 * A batch job never throws for individual failures, like laneta-server.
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
  let result;
  try {
    result = await sender.send(toOutgoing(item), { idempotencyKey: `email:${item.emailLogId}` });
  } catch (error) {
    // Network error, missing API key...: record it and let BullMQ retry.
    await markFailed(item, errorText(error), deps);
    throw error;
  }

  if (!result.ok) {
    const message = result.error || "Resend API error";
    console.error(`[email-queue] job ${deps.jobId ?? "-"}: Resend refused email ${item.emailLogId} (status ${result.statusCode ?? "-"}): ${message}`);
    await markFailed(item, message, deps);
    if (result.statusCode === 429) throw new EmailRateLimitedError(message);
    if (!isRetryableStatus(result.statusCode)) throw new UnrecoverableError(message);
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
    console.error(`[email-queue] job ${deps.jobId ?? "-"}: batch of ${batch.length} threw, sending one by one:`, errorText(error));
    return fallbackIndividualSends(batch, sender, deps);
  }

  if (!result.ok) {
    if (result.statusCode === 429) throw new EmailRateLimitedError(result.error);
    console.error(`[email-queue] job ${deps.jobId ?? "-"}: batch of ${batch.length} refused (status ${result.statusCode ?? "-"}): ${result.error}; sending one by one`);
    return fallbackIndividualSends(batch, sender, deps);
  }

  for (const [i, item] of batch.entries()) await markSent(item, result.ids[i] ?? null, deps);
  console.info(`[email-queue] sent a batch of ${batch.length} emails in one call`);
  return { kind: "batch", fallback: false, total: batch.length, resendIds: result.ids };
}

async function fallbackIndividualSends(batch: EmailJobItem[], sender: EmailSender, deps: ProcessEmailDeps): Promise<ProcessEmailResult> {
  let sentCount = 0;
  for (const item of batch) {
    try {
      const result = await sender.send(toOutgoing(item), { idempotencyKey: `email:${item.emailLogId}` });
      if (!result.ok) {
        await markFailed(item, result.error || "Resend API error", deps);
        continue;
      }
      await markSent(item, result.id, deps);
      sentCount++;
    } catch (error) {
      await markFailed(item, errorText(error), deps);
    }
  }
  console.info(`[email-queue] fallback: sent ${sentCount}/${batch.length} emails one by one`);
  return { kind: "batch", fallback: true, total: batch.length, sentCount };
}

// EmailLog updates never throw: a missing row or a DB hiccup must not turn a sent email into a retry.
async function markSent(item: EmailJobItem, resendId: string | null, deps: ProcessEmailDeps): Promise<void> {
  const db = deps.db ?? prisma;
  await db.emailLog
    .update({ where: { id: item.emailLogId }, data: { status: "sent", resendMessageId: resendId, sentAt: new Date(), errorMessage: null } })
    .catch((error: unknown) => console.error(`[email-queue] could not mark EmailLog ${item.emailLogId} sent:`, errorText(error)));
  await recordCampaignResult(item, "sent", null, deps);
}

async function markFailed(item: EmailJobItem, errorMessage: string, deps: ProcessEmailDeps): Promise<void> {
  const db = deps.db ?? prisma;
  await db.emailLog
    .update({ where: { id: item.emailLogId }, data: { status: "failed", errorMessage } })
    .catch((error: unknown) => console.error(`[email-queue] could not mark EmailLog ${item.emailLogId} failed:`, errorText(error)));
  await recordCampaignResult(item, "failed", errorMessage, deps);
}

async function recordCampaignResult(item: EmailJobItem, status: CampaignResult["status"], errorMessage: string | null, deps: ProcessEmailDeps): Promise<void> {
  if (!item.campaignId || !deps.onCampaignResult) return;
  try {
    await deps.onCampaignResult({ emailLogId: item.emailLogId, campaignId: item.campaignId, status, errorMessage });
  } catch (error) {
    console.error(`[email-queue] campaign hook failed for EmailLog ${item.emailLogId}:`, errorText(error));
  }
}
