import { prisma, type PrismaClient } from "@laneta/db";
import {
  acceptsMarketingEmail,
  CAMPAIGN_EMAIL_QUEUE,
  CAMPAIGN_START_QUEUE,
  recordRecipientResultById,
  recoverStuckCampaigns,
  runStepFanOut,
  type CampaignEmailJob,
  type CampaignStartJob,
} from "@laneta/core/campaigns";
import { EmailRateLimitedError, processEmailJob, type ProcessEmailDeps, type ProcessEmailResult } from "@laneta/core/email-queue";
import { UnrecoverableError, type Job } from "bullmq";
import type { CronJob } from "./cron";
import { isFinalAttempt } from "./email";
import type { QueueConsumer } from "./queues";

// The campaign side of the worker (laneta-server services/scheduler/campaignScheduler.js
// and the campaign half of services/email/emailWorker.js):
// - `campaign-start`: the fan-out of a step that was just claimed (runStepFanOut).
// - `campaign-email`: one email per recipient, through the same processEmailJob as the
//   `email` queue (idempotency key, EmailLog rules, retries), at CAMPAIGN_EMAIL_RATE_PER_SEC.
// - crons: campaign-steps (every minute, due steps) and campaign-recovery (every 10 minutes).

/**
 * Total time a campaign email may keep the queue paused on Resend 429s before it fails for
 * good. A budget of time, not a count of pauses, because each pause lasts as long as the
 * error's retryAfterMs, which can be a second (Resend's `retry-after`) or a minute.
 */
export const MAX_RATE_LIMIT_PAUSED_MS = 5 * 60_000;

/**
 * Campaign emails per second (default 1). Resend allows 10 requests per second per team by
 * default, shared by every sender (this queue, the `email` queue, direct sends from the API):
 * keep the sum under the team's limit. A 429 pauses the whole campaign queue.
 */
export function campaignEmailRate(env: Record<string, string | undefined> = process.env): number {
  const value = Number.parseFloat(env.CAMPAIGN_EMAIL_RATE_PER_SEC ?? "");
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/** BullMQ limiter for a rate in emails per second (fractions allowed, e.g. 0.5 = one every 2 s). */
export function limiterFor(ratePerSec: number): { max: number; duration: number } {
  return ratePerSec >= 1 ? { max: Math.floor(ratePerSec), duration: 1_000 } : { max: 1, duration: Math.round(1_000 / ratePerSec) };
}

export function campaignStartConsumer(deps: { fanOut?: (stepId: string) => Promise<unknown> } = {}): QueueConsumer<CampaignStartJob, unknown> {
  const fanOut = deps.fanOut ?? ((stepId: string) => runStepFanOut(stepId));
  return {
    queue: CAMPAIGN_START_QUEUE,
    process: (job) => fanOut(job.data.stepId),
    concurrency: 1,
  };
}

export type CampaignEmailResult = ProcessEmailResult | { kind: "skipped"; reason: string };

interface CampaignEmailDeps extends Pick<ProcessEmailDeps, "sender"> {
  db?: PrismaClient;
  env?: Record<string, string | undefined>;
}

/**
 * Sends one campaign email. Skipped when the recipient is no longer "queued" or its step
 * is no longer "sending" (canceled after the job was queued): its EmailLog is then failed.
 * Not sent, and the recipient fails ("opted out"), when the user no longer accepts
 * marketing email (unsubscribed, complained, banned or deleted since the fan-out).
 * A Resend 429 pauses the queue for the error's retryAfterMs without using an attempt,
 * until this email's pauses add up to more than MAX_RATE_LIMIT_PAUSED_MS; then it fails. On the last attempt any other error fails the email too,
 * so the step can finish (if even that can't be written, recovery picks it up).
 * Results go to recordRecipientResultById.
 */
export async function processCampaignEmail(
  job: Pick<Job<CampaignEmailJob>, "data" | "id" | "attemptsMade" | "opts"> & { updateData?(data: CampaignEmailJob): Promise<void> },
  deps: CampaignEmailDeps = {},
): Promise<CampaignEmailResult> {
  const db = deps.db ?? prisma;
  const data = job.data;
  try {
    const recipient = await db.campaignRecipient.findUnique({
      where: { id: data.campaignRecipientId },
      select: { status: true, userId: true, campaignStep: { select: { status: true } } },
    });
    const skip = !recipient ? "recipient deleted" : recipient.status !== "queued" ? `recipient is ${recipient.status}` : recipient.campaignStep?.status !== "sending" ? `step is ${recipient.campaignStep?.status}` : null;
    if (skip) {
      await db.emailLog.updateMany({ where: { id: data.emailLogId, status: "queued" }, data: { status: "failed", errorMessage: `Not sent: ${skip}` } });
      return { kind: "skipped", reason: skip };
    }
    if (!recipient!.userId || !(await acceptsMarketingEmail(recipient!.userId, db))) {
      await failEmail(db, data, "Not sent: opted out");
      return { kind: "skipped", reason: "opted out" };
    }

    // By the recipient's id (the job's own), not its emailLogId: that is cleared if the user
    // deletes their account meanwhile, and the recipient would stay "queued" forever.
    const onCampaignResult: ProcessEmailDeps["onCampaignResult"] = async (result) => {
      await recordRecipientResultById(data.campaignRecipientId, result.status, result.errorMessage, db);
    };
    return await processEmailJob(data, { db, sender: deps.sender, jobId: job.id, finalAttempt: isFinalAttempt(job), onCampaignResult });
  } catch (error) {
    if (!(error instanceof EmailRateLimitedError)) {
      if (isFinalAttempt(job) && !(error instanceof UnrecoverableError)) {
        await failEmail(db, data, `Failed after ${job.attemptsMade + 1} attempts: ${error instanceof Error ? error.message : String(error)}`).catch(() => {});
      }
      throw error;
    }
    const pausedMs = (data.rateLimitPausedMs ?? 0) + error.retryAfterMs;
    if (pausedMs > MAX_RATE_LIMIT_PAUSED_MS) {
      const message = `Rate limited by Resend for over ${MAX_RATE_LIMIT_PAUSED_MS / 60_000} minutes: ${error.message}`;
      await failEmail(db, data, message);
      throw new UnrecoverableError(message);
    }
    await job.updateData?.({ ...data, rateLimitPausedMs: pausedMs });
    throw error;
  }
}

/** The email will not be sent: its EmailLog (while queued) and its recipient fail. */
async function failEmail(db: PrismaClient, data: CampaignEmailJob, message: string): Promise<void> {
  await db.emailLog.updateMany({ where: { id: data.emailLogId, status: "queued" }, data: { status: "failed", errorMessage: message } });
  await recordRecipientResultById(data.campaignRecipientId, "failed", message, db);
}

export function campaignEmailConsumer(deps: CampaignEmailDeps = {}): QueueConsumer<CampaignEmailJob, CampaignEmailResult> {
  return {
    queue: CAMPAIGN_EMAIL_QUEUE,
    process: (job) => processCampaignEmail(job, deps),
    concurrency: 1,
    limiter: limiterFor(campaignEmailRate(deps.env)),
    rateLimitDelay: (error) => (error instanceof EmailRateLimitedError ? error.retryAfterMs : null),
  };
}

/** Every 10 minutes: re-queue steps and recipients a crash or a Redis outage left behind. */
export function campaignRecoveryJob(deps: { recover?: () => Promise<{ steps: number; recipients: number }> } = {}): CronJob {
  const recover = deps.recover ?? (() => recoverStuckCampaigns());
  return {
    name: "campaign-recovery",
    schedule: "*/10 * * * *",
    lockTtlMs: 5 * 60_000,
    run: async () => {
      const { steps, recipients } = await recover();
      if (steps + recipients > 0) console.info(`[campaign-recovery] re-queued ${steps} step(s), ${recipients} recipient(s)`);
    },
  };
}
