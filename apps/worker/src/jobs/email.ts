import {
  EMAIL_QUEUE_NAME,
  EMAIL_WORKER_CONCURRENCY,
  emailRatePerSec,
  EmailRateLimitedError,
  processEmailJob,
  rateLimiterFor,
  type EmailJobData,
  type ProcessEmailDeps,
  type ProcessEmailResult,
} from "@laneta/core/email-queue";
import type { Job } from "bullmq";
import type { QueueConsumer } from "./queues";

/** True when BullMQ won't retry this job if this attempt fails (no attempts left). */
export function isFinalAttempt(job: Pick<Job, "attemptsMade" | "opts">): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

/**
 * Consumer of the `email` queue (laneta-server services/email/emailWorker.js): 2 jobs
 * at a time, at most EMAIL_RATE_PER_SEC jobs per second (default 5 of Resend's 10 per
 * second per team, shared with campaigns and direct sends; laneta-server ran 4), and a
 * pause of the whole queue for Resend's `retry-after` (1 s without one, at most 60 s) when
 * Resend rate-limits us. The sending and EmailLog logic is processEmailJob in @laneta/core.
 * `deps` replaces the database and the sender in tests.
 */
export function emailConsumer(
  deps: Pick<ProcessEmailDeps, "db" | "sender" | "onCampaignResult"> & { env?: Record<string, string | undefined> } = {},
): QueueConsumer<EmailJobData, ProcessEmailResult> {
  const { env, ...processDeps } = deps;
  return {
    queue: EMAIL_QUEUE_NAME,
    process: (job) => processEmailJob(job.data, { ...processDeps, jobId: job.id, finalAttempt: isFinalAttempt(job) }),
    concurrency: EMAIL_WORKER_CONCURRENCY,
    limiter: rateLimiterFor(emailRatePerSec(env)),
    rateLimitDelay: (error) => (error instanceof EmailRateLimitedError ? error.retryAfterMs : null),
  };
}
