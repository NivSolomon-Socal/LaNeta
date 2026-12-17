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

/** Worker settings: 2 jobs at a time. */
export const EMAIL_WORKER_CONCURRENCY = 2;

/**
 * Jobs per second the `email` worker may start when EMAIL_RATE_PER_SEC isn't set. Each job
 * is one Resend request; a batch job of up to 100 emails is one request too. Resend allows
 * 10 requests per second per team by default, shared by every API key and every sender
 * (https://resend.com/docs/api-reference/rate-limit). This queue takes 5; the campaign queue
 * (CAMPAIGN_EMAIL_RATE_PER_SEC, default 1) and direct sends from the API share the rest.
 * Keep the sum under the team's limit (Resend settings → Usage) when raising either.
 * laneta-server ran 4.
 */
export const DEFAULT_EMAIL_RATE_PER_SEC = 5;

/** EMAIL_RATE_PER_SEC (jobs per second, fractions allowed), else the default. */
export function emailRatePerSec(env: Record<string, string | undefined> = process.env): number {
  const value = Number.parseFloat(env.EMAIL_RATE_PER_SEC ?? "");
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_EMAIL_RATE_PER_SEC;
}

/** A BullMQ limiter for a rate per second: whole rates per second, below 1 one job per longer window. */
export function rateLimiterFor(ratePerSec: number): { max: number; duration: number } {
  return ratePerSec >= 1 ? { max: Math.floor(ratePerSec), duration: 1_000 } : { max: 1, duration: Math.round(1_000 / ratePerSec) };
}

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
  /** Set for campaign emails; passed to the campaign hook (campaigns aren't ported yet). */
  campaignId?: string;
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
