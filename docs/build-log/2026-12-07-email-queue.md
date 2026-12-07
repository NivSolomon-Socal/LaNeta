# Email queue: BullMQ producer in @laneta/core and email consumer in apps/worker

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `email-queue` (from `dev`) |
| **PR** | [#52](https://github.com/NivSolomon-Socal/LaNeta/pull/52) → `dev` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `f83cee7` email-queue: BullMQ producer in @laneta/core and email consumer in apps/worker |
| **Tests** | core 373 (350 → 373 with 23 new), worker 13 (11 → 13 with 2 new, run with `TEST_REDIS_URL`), api 352, sports 128, redis 38, db 2 (2026-12-07) |
| **Depends on** | [Email](2026-12-07-email.md), [Worker](2026-12-07-worker.md), [Redis](2026-12-02-redis.md) (all in `dev`) |

## Why

laneta-server sent every email except the signup ones through a BullMQ `email` queue (hot-game alerts, odds-movement alerts, reward-delivered, campaigns), so sends are retried, rate-limited to Resend's limits and batched. The monorepo had the signup emails (sent directly) and `apps/worker`, but no queue: the features that need queued emails had nowhere to put them.

## What we verified (2026-12-07)

Read in laneta-server (read-only): `services/email/emailQueue.js`, `services/email/emailWorker.js`, `configs/ioredis.js`, the callers in `emailService.js` / `campaignService.js`, and `server.js` / `routes/admin.js`.
- Queue `email`, job name `send-email`; defaults 3 attempts, exponential backoff 5000 ms, `removeOnComplete` age 7 days, `removeOnFail` age 30 days.
- Worker concurrency 2, limiter 4 jobs / 1000 ms. Single jobs `{ emailLogId, to, subject, html, headers, tags, campaignId }`, key `email:<emailLogId>`; batch jobs `{ batch }` through `resend.batch.send` with key `batch:<sorted ids>` (SHA-256 above 256 characters) and a fallback to individual sends. 429 → `worker.rateLimit(60000)` + `RateLimitError`. Every other error retried. Campaign counters through `recordRecipientResult`.
- Callers: hot-game alert burst (batch), odds-movement alert, reward-delivered, campaign steps (`enqueueEmailBulk`). The welcome email and team notification were sent directly.
- `bullmq` 5.81.6 (latest 5.x) depends on `ioredis` 5.11.1 exactly, the version already in the repo, so there is one ioredis copy and its types line up.
- BullMQ refuses a Worker connection with `maxRetriesPerRequest` other than `null`; Queue (non-blocking) connections may set it. BullMQ waits for `ready` before the first command, so an unreachable Redis would make `queue.add` hang: checked in its source (`RedisConnection.waitUntilReady`).

## Goals
1. `enqueueEmail`, `enqueueEmailBulk`, `closeEmailQueue` on the `email` queue with laneta-server's defaults; typed single and batch jobs shared with the worker.
2. A worker in `apps/worker` with laneta-server's concurrency, limiter, idempotency keys, EmailLog updates and batch fallback.
3. Without `REDIS_URL`, emails are still sent (right away) and a warning says so once.
4. With Redis configured but down, the caller learns its email was not queued.
5. Processing logic in `@laneta/core`, testable with a fake sender.

## Non-goals
- Moving the welcome email or team notification to the queue (direct, as in laneta-server).
- The queued emails themselves (hot-game, odds-movement, reward-delivered, campaigns): each comes with its feature.
- Campaign counters: campaigns aren't ported; a hook is left.
- Queue counts in the admin system-health route: with the admin system routes.

## Anti-goals
- A sent email retried because a database update failed afterwards (EmailLog updates never throw).
- An `enqueueEmail` that hangs while Redis is down, or reports success without queueing.
- Real emails or the shared Redis in tests.

## Approaches
**A. Processing inside `apps/worker`.** Closest to the old file layout, but the no-Redis fallback would need a second copy and the tests a running worker.
**B. Processing in `@laneta/core/email-queue`, a thin BullMQ wrapper in the worker (picked).** One function for the worker and the no-Redis fallback; tested with a fake sender and the test DB. Picked in the user's brief.

## Design

### Jobs (`packages/core/src/email-queue/jobs.ts`)
`EMAIL_QUEUE_NAME` (`email`), `EMAIL_JOB_NAME` (`send-email`), `DEFAULT_EMAIL_JOB_OPTIONS`, `EMAIL_WORKER_CONCURRENCY` (2), `EMAIL_WORKER_LIMITER` (4 per 1000 ms). `EmailJobItem` `{ emailLogId, to, subject, html, headers?, tags?, campaignId? }`; `SingleEmailJob`, `BatchEmailJob` `{ batch }`, `EmailJobData`, `isBatchEmailJob`. The caller creates the `queued` EmailLog row and renders the HTML first.

### Producer (`producer.ts`)
- `enqueueEmail(data, opts?)` adds a `send-email` job (per-job `opts` such as `delay`, `jobId`, `priority` override the defaults) and returns `{ queued: true, jobId }`. `enqueueEmailBulk(jobs)` uses `addBulk`. `closeEmailQueue()` closes the queue and its connection.
- The queue is created on first use from `REDIS_URL`. `setEmailQueue(queue, redis?)` injects one (tests); `createEmailQueue(redis, { prefix? })` builds a real one.
- **No `REDIS_URL`:** `processEmailJob` runs right away with Resend (or `setDirectSendDeps` in tests); a warning is logged once; `opts` (delays) are ignored; a failed send is returned as `{ queued: false, result: null, error }` and recorded in the EmailLog, not thrown.
- **Redis configured but unreachable:** the producer waits up to 3 s for the connection, then throws `EmailQueueUnavailableError`; errors from `add` (e.g. connection lost mid-command) are thrown too. Nothing is queued in either case, so the caller decides whether to retry or mark its EmailLog failed. A caller that retries should pass a `jobId` to deduplicate.

### Connections (`connection.ts`)
They can't reuse the fail-fast clients of `@laneta/redis` / `@laneta/core/realtime`, whose `maxRetriesPerRequest: 1` BullMQ refuses for workers.
- Producer: `createProducerConnection(url)` → own ioredis with `enableOfflineQueue: false`, `maxRetriesPerRequest: 1`, 2 s connect and 5 s command timeouts, capped reconnect backoff. Commands fail instead of queueing while Redis is down.
- Worker: `createWorkerConnection(url)` → own ioredis with `maxRetriesPerRequest: null` and the default offline queue, so it waits out an outage; BullMQ duplicates it for its blocking reads.
- Both log each kind of connection error once until reconnected.

### Processing (`processor.ts`)
`processEmailJob(data, { db?, sender?, onCampaignResult?, jobId? })`. `from` and `replyTo` come from `getEmailConfig()` at send time.
- Single: `sender.send` with key `email:<emailLogId>`. Success → EmailLog `sent`, `resendMessageId`, `sentAt`, `errorMessage` cleared. Failure → EmailLog `failed` with the error text, then throws: `EmailRateLimitedError` for 429, BullMQ `UnrecoverableError` (no retry) for other 4xx except 408/409, `EmailSendError` otherwise; a thrown sender error is recorded and rethrown. A later successful attempt turns the row back to `sent`.
- Batch: `sender.sendBatch` with `buildBatchIdempotencyKey(ids)`; success marks every row `sent` with its id (null if Resend's answer has an unexpected shape). A 429 throws `EmailRateLimitedError`; any other failure (refused or thrown) falls back to one `send` per email with `email:<id>`, each marked `sent` or `failed`. A batch job never throws for individual failures. A sender without `sendBatch` always sends one by one.
- EmailLog updates are logged on failure, never thrown. `onCampaignResult` is called for emails with a `campaignId` (best effort); TODO: campaigns wire `recordRecipientResult` here.

### Sender (`packages/core/src/email/sender.ts`)
`SendResult` failures carry `statusCode`; new optional `EmailSender.sendBatch` (Resend batch API, max 100 emails, no `scheduledAt`), implemented by the Resend sender.

### Worker (`apps/worker/src/email-worker.ts`, `index.ts`)
`startEmailWorker(redisUrl, { deps?, prefix? })`: BullMQ `Worker` on `email` with concurrency 2 and limiter 4/s calling `processEmailJob`. On `EmailRateLimitedError` it pauses the queue for 60 s (`queue.rateLimit`; `Worker#rateLimit` is deprecated) and throws `RateLimitError`, so the job is retried without using an attempt. `index.ts` starts it next to Socket.io (the worker already requires `REDIS_URL`) and closes it on SIGTERM/SIGINT before exiting, letting in-flight jobs finish.

### Deliberate changes from laneta-server
- Non-retryable Resend errors (4xx except 408/409/429) are not retried; laneta-server retried everything 3 times.
- No inline logo attachments: the ported templates load the logo from `EMAIL_LOGO_URL`.
- A successful retry clears the earlier `errorMessage`.
- Without Redis, emails are sent right away instead of failing to connect.

### Config
No new env vars. `REDIS_URL` (worker, and any app that enqueues), `RESEND_API_KEY` and the optional `EMAIL_FROM` / `EMAIL_REPLY_TO` are now read by the worker too.

## Ops, in order
1. Worker service: set `RESEND_API_KEY` (and `EMAIL_FROM` / `EMAIL_REPLY_TO` if overridden) next to `REDIS_URL`.
2. Redis: `noeviction` (BullMQ warns otherwise), as the target architecture says.
3. Don't run the old server's email worker and the new one against the same Redis and queue name at the same time.

## Calls made by Claude
- New subpath `@laneta/core/email-queue` rather than growing `@laneta/core/email` (2026-12-07).
- Connection factories in core, not `@laneta/redis`, to avoid a new workspace dependency (2026-12-07).
- 3 s ready wait, then `EmailQueueUnavailableError`, instead of letting `queue.add` hang (2026-12-07).
- 4xx except 408/409/429 not retried (`UnrecoverableError`) (2026-12-07).
- Direct-send failures returned, not thrown, without Redis, matching the queued path where a send failure never reaches the caller (2026-12-07).
- Worker tests run one file at a time and migrate the test DB when `TEST_REDIS_URL` is set (2026-12-07).

## Changelog

### 2026-12-07: PR opened
- **Changed:** PR #52 opened into `dev` (approved in the user's brief). Docs only.

### 2026-12-07: first version
- **Why:** port of laneta-server's BullMQ email queue. **Asked by:** the user.
- **Changed:** `@laneta/core/email-queue` (producer, typed jobs, processing); BullMQ `email` consumer in `apps/worker`; `EmailSender.sendBatch` and failure status codes; `bullmq` 5.81.6 in core and worker.
- **Commits:** `f83cee7` email-queue: BullMQ producer in @laneta/core and email consumer in apps/worker.
- **Files:** `packages/core/src/email-queue/{jobs,connection,producer,processor,index}.ts` (new), `producer.test.ts`, `processor.test.ts` (new), `packages/core/src/email/sender.ts`, `packages/core/src/email/index.ts`, `packages/core/package.json`, `apps/worker/src/email-worker.ts` (new), `apps/worker/src/email-worker.test.ts` (new), `apps/worker/src/index.ts`, `apps/worker/vitest.config.ts`, `apps/worker/package.json`, `pnpm-lock.yaml`, `docs/architecture/current-architecture.md`, `MIGRATION.md`.
- **Tests:** core 350 → 373, worker 11 → 13.
- **Checked:** `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm test`, `pnpm build` all green; the end-to-end test against a private Redis.

## Implementation

| Commit | Subject |
|---|---|
| `f83cee7` | email-queue: BullMQ producer in @laneta/core and email consumer in apps/worker |

Tests:
- `packages/core/src/email-queue/processor.test.ts` (test DB, fake sender): single success (from/replyTo, key, EmailLog sent); 5xx → `failed` + retryable `EmailSendError`; 422 → `UnrecoverableError`; 429 → `EmailRateLimitedError`; thrown error recorded and rethrown; failed then successful retry; campaign hook (a failing hook doesn't fail the send); batch success with the sorted-id key; batch refused → individual sends with `email:<id>`, mixed sent/failed; batch thrown → fallback; 429 batch throws without fallback; sender without `sendBatch`; `isRetryableStatus`; long batch keys hashed.
- `packages/core/src/email-queue/producer.test.ts` (fake queue): defaults; per-job options; batch jobs; bulk; a failing `add` reaches the caller; `closeEmailQueue`; unreachable Redis → `EmailQueueUnavailableError`; no `REDIS_URL` → sent right away through the processor, warning once; a failed direct send returned with the EmailLog `failed`.
- `apps/worker/src/email-worker.test.ts` (needs `TEST_REDIS_URL` + test DB, fake sender): enqueue → real BullMQ → worker → EmailLog `sent`, job carries the default options; a batch job goes out in one batch call.

## Verification
- `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm test`, `pnpm build`: green on test DB `laneta_test_email_queue` (dropped afterwards).
- `pnpm test` again with `TEST_REDIS_URL=redis://localhost:3962/15` (a private `redis-server --port 3962 --save "" --appendonly no`, shut down afterwards): all green, worker 13 passed including the end-to-end email queue test.
