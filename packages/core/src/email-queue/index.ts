// BullMQ `email` queue: job types, producer (enqueue from any app) and the
// processing code apps/worker runs for each job.
export { createProducerConnection, createWorkerConnection } from "./connection";
export * from "./jobs";
export {
  buildBatchIdempotencyKey,
  EmailRateLimitedError,
  isRetryableStatus,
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
  setDirectSendDeps,
  setEmailQueue,
  type EmailQueueLike,
  type EnqueueResult,
} from "./producer";
