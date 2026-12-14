import { prisma, type PrismaClient } from "@laneta/db";
import {
  acceptsMarketingEmail,
  CAMPAIGN_EMAIL_QUEUE,
  CAMPAIGN_START_QUEUE,
  recordRecipientResult,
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

/** Resend 429 pauses a campaign email may cause before it fails for good. */
export const MAX_RATE_LIMIT_PAUSES = 5;

/**
 * Campaign emails per second (default 1). Keep campaign + system email (the `email` queue)
 * under the Resend account's request limit (2/s unless Resend raised it): on a 429 the
 * whole campaign queue pauses for 60 s anyway.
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
 * A Resend 429 pauses the queue without using an attempt, at most MAX_RATE_LIMIT_PAUSES
 * times; then the email fails. On the last attempt any other error fails the email too,
 * so the step can finish (if even that can't be written, recovery picks it up).
 * Results go to recordRecipientResult.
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
      await failEmail(db, data.emailLogId, "Not sent: opted out");
      return { kind: "skipped", reason: "opted out" };
    }

    const onCampaignResult: ProcessEmailDeps["onCampaignResult"] = async (result) => {
      await recordRecipientResult(result.emailLogId, result.status, result.errorMessage, db);
    };
    return await processEmailJob(data, { db, sender: deps.sender, jobId: job.id, finalAttempt: isFinalAttempt(job), onCampaignResult });
  } catch (error) {
    if (!(error instanceof EmailRateLimitedError)) {
      if (isFinalAttempt(job) && !(error instanceof UnrecoverableError)) {
        await failEmail(db, data.emailLogId, `Failed after ${job.attemptsMade + 1} attempts: ${error instanceof Error ? error.message : String(error)}`).catch(() => {});
      }
      throw error;
    }
    const pauses = (data.rateLimitPauses ?? 0) + 1;
    if (pauses > MAX_RATE_LIMIT_PAUSES) {
      const message = `Rate limited by Resend ${MAX_RATE_LIMIT_PAUSES} times: ${error.message}`;
      await failEmail(db, data.emailLogId, message);
      throw new UnrecoverableError(message);
    }
    await job.updateData?.({ ...data, rateLimitPauses: pauses });
    throw error;
  }
}

/** The email will not be sent: its EmailLog (while queued) and its recipient fail. */
async function failEmail(db: PrismaClient, emailLogId: string, message: string): Promise<void> {
  await db.emailLog.updateMany({ where: { id: emailLogId, status: "queued" }, data: { status: "failed", errorMessage: message } });
  await recordRecipientResult(emailLogId, "failed", message, db);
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
