import {
  EMAIL_QUEUE_NAME,
  EMAIL_WORKER_CONCURRENCY,
  EMAIL_WORKER_LIMITER,
  EmailRateLimitedError,
  processEmailJob,
  type EmailJobData,
  type ProcessEmailDeps,
  type ProcessEmailResult,
} from "@laneta/core/email-queue";
import type { Job } from "bullmq";
import { trackEmailJob } from "../analytics";
import type { QueueConsumer } from "./queues";

/** True when BullMQ won't retry this job if this attempt fails (no attempts left). */
export function isFinalAttempt(job: Pick<Job, "attemptsMade" | "opts">): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

/**
 * Consumer of the `email` queue (laneta-server services/email/emailWorker.js): 2 jobs
 * at a time, at most 4 per second, and a 60 s pause of the whole queue when Resend
 * rate-limits us. The sending and EmailLog logic is processEmailJob in @laneta/core.
 * `deps` replaces the database and the sender in tests.
 */
export function emailConsumer(
  deps: Pick<ProcessEmailDeps, "db" | "sender" | "onCampaignResult"> & { track?: typeof trackEmailJob } = {},
): QueueConsumer<EmailJobData, ProcessEmailResult> {
  const track = deps.track ?? ((data: EmailJobData, outcome: Parameters<typeof trackEmailJob>[1]) => trackEmailJob(data, outcome, deps.db));
  return {
    queue: EMAIL_QUEUE_NAME,
    process: async (job) => {
      const attempt = { attempt: job.attemptsMade + 1, final: isFinalAttempt(job) };
      try {
        const result = await processEmailJob(job.data, { ...deps, jobId: job.id, finalAttempt: attempt.final });
        // PostHog email_sent / email_send_failed per email, read back from EmailLog.
        track(job.data, attempt);
        return result;
      } catch (error) {
        track(job.data, { ...attempt, error });
        throw error;
      }
    },
    concurrency: EMAIL_WORKER_CONCURRENCY,
    limiter: { ...EMAIL_WORKER_LIMITER },
    rateLimitDelay: (error) => (error instanceof EmailRateLimitedError ? error.retryAfterMs : null),
  };
}
