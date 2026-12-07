import {
  createWorkerConnection,
  EMAIL_QUEUE_NAME,
  EMAIL_WORKER_CONCURRENCY,
  EMAIL_WORKER_LIMITER,
  EmailRateLimitedError,
  processEmailJob,
  type EmailJobData,
  type ProcessEmailDeps,
  type ProcessEmailResult,
} from "@laneta/core/email-queue";
import { Queue, RateLimitError, Worker } from "bullmq";

/**
 * BullMQ consumer of the `email` queue (laneta-server services/email/emailWorker.js).
 * The sending and EmailLog updates live in @laneta/core/email-queue; this only wires
 * them to BullMQ: concurrency 2, at most 4 jobs/s, and a 60 s pause of the whole
 * queue when Resend answers 429.
 */
export function startEmailWorker(redisUrl: string, options: { deps?: ProcessEmailDeps; prefix?: string } = {}) {
  const connection = createWorkerConnection(redisUrl);
  const prefix = options.prefix ? { prefix: options.prefix } : {};
  // Only used to pause the queue on a Resend 429 (Worker#rateLimit is deprecated).
  const queue = new Queue(EMAIL_QUEUE_NAME, { connection, ...prefix });
  queue.on("error", (error) => console.warn("[email-worker] queue error:", error.message));

  const worker = new Worker<EmailJobData, ProcessEmailResult>(
    EMAIL_QUEUE_NAME,
    async (job) => {
      try {
        return await processEmailJob(job.data, { ...options.deps, jobId: job.id });
      } catch (error) {
        if (error instanceof EmailRateLimitedError) {
          console.warn(`[email-worker] Resend rate limit; pausing the queue for ${error.retryAfterMs / 1000}s`);
          await queue.rateLimit(error.retryAfterMs);
          throw new RateLimitError(); // retried later, not counted as an attempt
        }
        throw error;
      }
    },
    { connection, concurrency: EMAIL_WORKER_CONCURRENCY, limiter: EMAIL_WORKER_LIMITER, ...prefix },
  );

  worker.on("failed", (job, error) => console.error(`[email-worker] job ${job?.id} failed (attempt ${job?.attemptsMade}): ${error.message}`));
  worker.on("error", (error) => console.error("[email-worker] worker error:", error.message));
  console.log("[email-worker] consuming the email queue");

  async function close(): Promise<void> {
    await worker.close();
    await queue.close();
    await connection.quit().catch(() => connection.disconnect());
  }

  return { worker, close };
}
