// BullMQ `email` queue: job types, producer (enqueue from any app) and the
// processing code apps/worker runs for each job.
export * from "./jobs";
export {
  buildBatchIdempotencyKey,
  EmailRateLimitedError,
  processEmailJob,
  type CampaignResult,
  type ProcessEmailDeps,
  type ProcessEmailResult,
} from "./processor";
export {
  closeEmailQueue,
  createEmailQueue,
  EmailQueueUnavailableError,
  enqueueEmail,
  enqueueEmailBulk,
  getEmailQueueCounts,
  onEmailsQueued,
  setDirectSendDeps,
  setEmailQueue,
  type EmailQueueCounts,
  type EmailQueueLike,
  type EnqueueResult,
} from "./producer";
