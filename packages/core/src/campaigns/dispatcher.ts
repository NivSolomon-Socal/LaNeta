import { getSharedRedisClient, waitForRedis, type RedisClient } from "@laneta/redis";
import { Queue, type JobsOptions } from "bullmq";
import type { EmailJobItem } from "../email-queue/jobs";

// Delivery boundary of campaigns. laneta-server pushed one BullMQ job per recipient
// (services/email/emailQueue.js) and drained the queue on cancel. Here two queues:
//
// - `campaign-start`: one job per step being sent. The API (send, send-now) and the
//   scheduler only claim the step and queue this job; apps/worker resolves the audience,
//   creates the recipients and queues their emails (runStepFanOut). A big audience
//   never runs inside an HTTP request.
// - `campaign-email`: one job per recipient, job id `campaign-recipient-<id>` (a
//   re-queue of the same recipient is a no-op while the job exists). Its own queue, so a
//   large campaign never holds up system emails on the `email` queue, with its own rate
//   limit (CAMPAIGN_EMAIL_RATE_PER_SEC).
//
// Both need Redis: without REDIS_URL sending a campaign fails with
// CampaignQueueUnavailableError (the route answers 503) instead of leaving recipients
// "queued" forever.

export const CAMPAIGN_START_QUEUE = "campaign-start";
export const CAMPAIGN_EMAIL_QUEUE = "campaign-email";
export const CAMPAIGN_START_JOB = "start-step";
export const CAMPAIGN_EMAIL_JOB = "send-campaign-email";

/** BullMQ job ids can't contain ":". */
export const startJobId = (stepId: string) => `campaign-step-${stepId}`;
export const recipientJobId = (recipientId: string) => `campaign-recipient-${recipientId}`;

/**
 * Fan-out jobs are removed once finished (completed or failed), so the recovery sweep can
 * queue the same step again; a re-run is safe (see runStepFanOut).
 */
export const CAMPAIGN_START_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 10_000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const satisfies JobsOptions;

/**
 * Same retries as the `email` queue (3 attempts, exponential from 5 s). Finished jobs are
 * kept a day, so re-queueing a recipient whose job already ran stays a no-op.
 */
export const CAMPAIGN_EMAIL_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 24 * 3600 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const satisfies JobsOptions;

/** One email to one campaign recipient, already rendered. Sent by the worker through processEmailJob. */
export interface CampaignEmailJob extends EmailJobItem {
  campaignId: string;
  campaignStepId: string;
  campaignRecipientId: string;
  /** `"Name" <address>` of the step, or the default sender. */
  from: string;
  to: string;
  /** Ms this email has paused the queue on Resend 429s so far (the worker gives up after MAX_RATE_LIMIT_PAUSED_MS). */
  rateLimitPausedMs?: number;
}

export interface CampaignStartJob {
  stepId: string;
}

export interface CampaignDispatcher {
  /** Queues the fan-out of a step that was just claimed ("sending"). */
  startStep(stepId: string): Promise<void>;
  /** Queues recipient emails (after their EmailLog rows exist and they are "queued"). */
  enqueueRecipients(jobs: CampaignEmailJob[]): Promise<void>;
  /**
   * Recovery: queues these emails again. A job still waiting, delayed or running is left
   * alone; one BullMQ keeps as failed or completed (it would block a new job with the same
   * id for days) is removed first.
   */
  requeueRecipients(jobs: CampaignEmailJob[]): Promise<void>;
  /** Removes the not-yet-started email jobs of these recipients; returns how many. Running jobs still finish. */
  removeRecipientJobs(recipientIds: string[]): Promise<number>;
}

/** Campaign sending needs Redis (REDIS_URL), or Redis is unreachable. */
export class CampaignQueueUnavailableError extends Error {
  constructor(message = "Campaign sending needs Redis (REDIS_URL is not set)") {
    super(message);
    this.name = "CampaignQueueUnavailableError";
  }
}

const READY_TIMEOUT_MS = 3_000;

/** The two campaign queues on one Redis connection. */
export function createCampaignQueues(redis: RedisClient, options: { prefix?: string } = {}) {
  const prefix = options.prefix ? { prefix: options.prefix } : {};
  const start = new Queue<CampaignStartJob>(CAMPAIGN_START_QUEUE, { connection: redis, defaultJobOptions: CAMPAIGN_START_JOB_OPTIONS, ...prefix });
  const email = new Queue<CampaignEmailJob>(CAMPAIGN_EMAIL_QUEUE, { connection: redis, defaultJobOptions: CAMPAIGN_EMAIL_JOB_OPTIONS, ...prefix });
  start.on("error", (error) => console.warn("[campaigns] start queue error:", error.message));
  email.on("error", (error) => console.warn("[campaigns] email queue error:", error.message));
  return { start, email };
}

/** A dispatcher on BullMQ queues (the default one uses the shared REDIS_URL client). */
export function bullmqDispatcher(getQueues: () => { redis: RedisClient; start: Queue<CampaignStartJob>; email: Queue<CampaignEmailJob> } | null): CampaignDispatcher {
  async function ready() {
    const queues = getQueues();
    if (!queues) throw new CampaignQueueUnavailableError();
    if (!(await waitForRedis(queues.redis, READY_TIMEOUT_MS))) throw new CampaignQueueUnavailableError("Redis is unreachable; the campaign was not queued");
    return queues;
  }
  return {
    async startStep(stepId) {
      const { start } = await ready();
      await start.add(CAMPAIGN_START_JOB, { stepId }, { jobId: startJobId(stepId) });
    },
    async enqueueRecipients(jobs) {
      if (jobs.length === 0) return;
      const { email } = await ready();
      await email.addBulk(jobs.map((data) => ({ name: CAMPAIGN_EMAIL_JOB, data, opts: { jobId: recipientJobId(data.campaignRecipientId) } })));
    },
    async requeueRecipients(jobs) {
      if (jobs.length === 0) return;
      const { email } = await ready();
      const fresh: CampaignEmailJob[] = [];
      for (const data of jobs) {
        const existing = await email.getJob(recipientJobId(data.campaignRecipientId));
        if (existing) {
          const state = await existing.getState();
          if (state !== "failed" && state !== "completed") continue; // still in the queue
          await existing.remove();
        }
        fresh.push(data);
      }
      if (fresh.length > 0) {
        await email.addBulk(fresh.map((data) => ({ name: CAMPAIGN_EMAIL_JOB, data, opts: { jobId: recipientJobId(data.campaignRecipientId) } })));
      }
    },
    async removeRecipientJobs(recipientIds) {
      if (recipientIds.length === 0) return 0;
      const { email } = await ready();
      let removed = 0;
      for (let i = 0; i < recipientIds.length; i += 500) {
        const results = await Promise.all(recipientIds.slice(i, i + 500).map((id) => email.remove(recipientJobId(id)).catch(() => 0)));
        removed += results.reduce<number>((sum, r) => sum + (r === 1 ? 1 : 0), 0);
      }
      return removed;
    },
  };
}

let defaultQueues: { redis: RedisClient; start: Queue<CampaignStartJob>; email: Queue<CampaignEmailJob> } | null | undefined;

function sharedQueues() {
  if (defaultQueues !== undefined) return defaultQueues;
  const redis = getSharedRedisClient();
  defaultQueues = redis ? { redis, ...createCampaignQueues(redis) } : null;
  return defaultQueues;
}

const defaultDispatcher = bullmqDispatcher(sharedQueues);
let current: CampaignDispatcher = defaultDispatcher;

export function getCampaignDispatcher(): CampaignDispatcher {
  return current;
}

/** Replace the dispatcher (tests). No argument restores the default (BullMQ on REDIS_URL). */
export function setCampaignDispatcher(dispatcher?: CampaignDispatcher): void {
  current = dispatcher ?? defaultDispatcher;
}

/** Closes the default queues (graceful shutdown, tests). Not the shared Redis connection. */
export async function closeCampaignQueues(): Promise<void> {
  const closing = defaultQueues;
  defaultQueues = undefined;
  if (closing) await Promise.allSettled([closing.start.close(), closing.email.close()]);
}
