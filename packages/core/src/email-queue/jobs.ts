import type { JobsOptions } from "bullmq";

// Job shapes and settings of the BullMQ `email` queue, ported from laneta-server
// services/email/emailQueue.js. Shared by the producer (any app) and the consumer (apps/worker).

export const EMAIL_QUEUE_NAME = "email";
export const EMAIL_JOB_NAME = "send-email";

/** Same defaults as laneta-server: 3 attempts, exponential backoff from 5 s, keep finished jobs 7 / 30 days. */
export const DEFAULT_EMAIL_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 7 * 24 * 3600 },
  removeOnFail: { age: 30 * 24 * 3600 },
} as const satisfies JobsOptions;

/** Worker settings: 2 jobs at a time, at most 4 jobs per second (a batch job is one Resend call). */
export const EMAIL_WORKER_CONCURRENCY = 2;
export const EMAIL_WORKER_LIMITER = { max: 4, duration: 1_000 } as const;

/**
 * One email. The caller creates its EmailLog row (status `queued`) and renders the
 * HTML first; the worker adds `from` / `replyTo` from the email config and sends it
 * with the idempotency key `email:<emailLogId>`.
 */
export interface EmailJobItem {
  emailLogId: string;
  to: string | string[];
  subject: string;
  html: string;
  headers?: Record<string, string>;
  tags?: { name: string; value: string }[];
  /** Set for campaign emails; passed to the campaign hook. */
  campaignId?: string;
  /** Sender for this email; default the configured EMAIL_FROM (campaign steps have their own). */
  from?: string;
}

export type SingleEmailJob = EmailJobItem;

/** Several emails sent with one Resend batch call (max 100); falls back to one call per email. */
export interface BatchEmailJob {
  batch: EmailJobItem[];
}

export type EmailJobData = SingleEmailJob | BatchEmailJob;

export function isBatchEmailJob(data: EmailJobData): data is BatchEmailJob {
  return Array.isArray((data as BatchEmailJob).batch);
}
