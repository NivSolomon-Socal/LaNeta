# Email queue: BullMQ `email` queue in @laneta/core, consumer in apps/worker

| | |
|---|---|
| **Status** | ✅ merged into `worker` (ships with #34) |
| **Branch** | `email-queue` |
| **PR** | [#56](https://github.com/NivSolomon-Socal/LaNeta/pull/56) → `worker`, merged 2026-12-09; reaches `main` with [#34](https://github.com/NivSolomon-Socal/LaNeta/pull/34) |
| **Dates** | started 2026-12-08 · merged into `worker` 2026-12-09 |
| **Last updated** | 2026-12-09 |
| **Last logged commit** | `40df2af` email-queue: architecture - @laneta/core/email-queue, email consumer, rateLimitDelay |
| **Tests** | core 303, worker 43 (31 against a real Redis and the test database), api 254, redis 40, db 2 (2026-12-08) |
| **Depends on** | `email` (merged), `worker` (#34, open) |
| **Stacked on** | was stacked on `worker` (#34); merged into it 2026-12-09 |

## Why
laneta-server sends every non-signup email through a BullMQ queue (`services/email/emailQueue.js` + `emailWorker.js`): hot-game alerts, odds-movement alerts, reward-delivered and campaign emails. None of those features can move until the queue and its consumer exist. A first port (PR #52) was built on the `dev` branch and closed when `dev` was deleted; since then `main` changed the email sender (a `retryable` rule) and the `EmailLog` write rules (status only moves forward), and the worker gained shared job runners. This step rebuilds #52 on top of those.

## What we verified (2026-12-08)
- #52's own work is one commit, `f83cee7` (still on GitHub as `refs/pull/52/head`); everything else in that PR was `dev`.
- `main`'s welcome email writes `EmailLog` only while the row is `queued`, and the Resend webhook can find a row by its `email_log_id` tag before the row has a Resend id, so "resendMessageId is null" can't tell our failures from the webhook's. Hence: a failed attempt with retries left doesn't set `failed` at all.
- `main`'s `isRetryableResendError`: no status, 5xx, `rate_limit_exceeded` and `concurrent_idempotent_requests` are retryable; quota errors are 429 too but are not.
- BullMQ 5.81.6: `Queue#rateLimit(ms)` + `throw new RateLimitError()` puts the job back without counting an attempt (`Worker#rateLimit` is deprecated); confirmed by a test with `attempts: 1`. During processing `job.attemptsMade` counts the previous attempts.
- Not observed: a real Resend 429, the real Resend batch API (all sends are faked in tests).

## Goals
1. Any app can queue an email (single or batch) with one call; apps/worker sends it.
2. Transient failures are retried (3 attempts, backoff from 5 s); permanent ones fail at once.
3. A Resend rate limit pauses the whole queue instead of burning attempts.
4. `EmailLog` ends `sent` or `failed`, and never undoes a status the webhook recorded.
5. Works without Redis in local runs.

## Non-goals
- The emails that use the queue (hot game, odds movement, reward delivered, campaigns): each moves with its feature. Until then nothing enqueues.
- Campaign counters: the `onCampaignResult` hook stays a TODO until campaigns move.
- Turning off laneta-server's `emailWorker.js`: with the first producer that moves.

## Anti-goals
- An email sent twice: every send uses an idempotency key (`email:<emailLogId>`, or the batch key).
- A `delivered` / `bounced` row turned back into `sent` or `failed` by a late worker write.
- A daily quota error retried in a loop.

## Approaches
**Port #52 as is (cherry-pick)** vs. **rebuild it on `main`'s rules (picked, plan approved by the user).** A cherry-pick would have brought its own Redis connection code, its own retry rule (any 4xx except 408/409/429 is final) and unconditional `EmailLog` writes, all of which `main` now does differently.

**Rate-limit pause:** inside the email consumer (#52) vs. **a generic `rateLimitDelay` in the worker's queue runner (picked by Claude)**, so any future consumer (e.g. a provider with its own 429) gets the same behaviour.

## Design
### Producer (`@laneta/core/email-queue`)
- `enqueueEmail(data, opts?)`, `enqueueEmailBulk(jobs)`: queue `email`, job `send-email`, defaults 3 attempts, exponential backoff from 5 s, completed kept 7 days, failed 30 days. Per-job options override (`delay`, `jobId`, `priority`, `attempts`).
- Uses the shared fail-fast `@laneta/redis` client. Redis set but not ready within 3 s → `EmailQueueUnavailableError`; nothing queued, the caller decides.
- No `REDIS_URL`: the job is processed right away by `processEmailJob` (warning logged once); failures are returned, not thrown.
- Job data: `{ emailLogId, to, subject, html, headers?, tags?, campaignId? }`, or `{ batch: [...] }` (max 100). The caller creates the `queued` EmailLog and renders the HTML.
### Processing (`processEmailJob`)
- Single: Resend with key `email:<emailLogId>`. Sent → `EmailLog` `sent` (id, `sentAt`, error cleared).
- Failure, by Resend's answer: 429 rate limit → `EmailRateLimitedError` (queue paused 60 s, attempt not counted); not retryable (invalid address, bad key, quota) → `failed` + `UnrecoverableError`; retryable (network, timeout, 5xx) → `errorMessage` recorded, `failed` only on the last attempt, `EmailSendError` so BullMQ retries.
- Batch: one Resend batch call keyed by the sorted EmailLog ids (SHA-256 above 256 characters); 429 rate limit → `EmailRateLimitedError`; Resend refused it for good (4xx) → each email is sent on its own and marked `sent` or `failed`, and the job succeeds; the call threw (network, timeout) or Resend answered a retryable error (5xx) → the job throws and BullMQ retries the same batch with the same key (rows stay `queued` with the error, `failed` on the last attempt). It never falls back to one-by-one there: Resend may have accepted the batch, and sending singly would duplicate every email.
- Every `EmailLog` write applies only while the row is `queued`; if the webhook got there first, its status stays and only the Resend id and `sentAt` are filled in.
- `onCampaignResult`: once per campaign email, when sent or failed for good.
### Sender (`@laneta/core/email`)
- Failures carry `retryable` (main's rule) and Resend's `statusCode`; `sendBatch` uses `resend.batch.send` (drops `scheduledAt`, which the batch API doesn't take).
### Worker (`apps/worker`)
- `emailConsumer()` in the job registry: concurrency 2, limiter 4 jobs/s, `finalAttempt` = `attemptsMade + 1 >= attempts`, `rateLimitDelay` for `EmailRateLimitedError`.
- Queue runner: `rateLimitDelay(error)` → `Queue#rateLimit(ms)` and `RateLimitError` (requires a `limiter`); `rateLimited` count in `/health`; optional key `prefix` (tests).
### Config
- `RESEND_API_KEY` (and optionally `EMAIL_FROM`, `EMAIL_REPLY_TO`) on the worker; `REDIS_URL` on every app that enqueues.

Deliberate changes from laneta-server: 4xx refusals other than the rate limit aren't retried (it retried everything 3 times); a 429 quota error fails the email; `EmailLog` isn't marked `failed` on attempts that will be retried, and never overwrites a webhook status; without Redis emails are sent right away instead of the connection failing; a successful retry clears the earlier error; no inline logo attachments (templates load the logo from a URL); `queue.rateLimit` instead of the deprecated `Worker#rateLimit`.

## Ops, in order
1. `RESEND_API_KEY` on the worker service.
2. When the first producer moves here, stop laneta-server's email worker in the same release (both consume a queue named `email` only if they share a Redis; check before cutover).

## Calls made by Claude
- Generic `rateLimitDelay` in the queue runner instead of email-specific pausing (2026-12-08).
- `failed` only on the last attempt; non-final failures keep the row `queued` with `errorMessage` (2026-12-08).
- A 429 quota error is not a rate limit: the email fails for good, following `main`'s `retryable` rule (2026-12-08).
- The campaign hook fires once per final outcome instead of on every attempt (2026-12-08).
- The worker's test files run one at a time and the Redis suites set up the test database (2026-12-08).

## Changelog
### 2026-12-13: a failed batch is retried, not resent one by one
- **Why:** code review of #34 found that a batch failing for a retryable reason (Resend 5xx, outage) fell back to single sends that marked every failure `failed` and returned normally, so BullMQ's retries never ran; and a batch that timed out after Resend accepted it was resent singly under different idempotency keys, emailing everyone twice. **Asked by:** the user ("fix the three important ones").
- **Changed:** `processBatch` throws on a thrown call or a retryable answer (`EmailSendError`), recording the error on the rows (`failed` on the last attempt), so the retry reuses the batch key. Only a non-retryable refusal (4xx) still falls back to one-by-one, so a single bad address doesn't block the rest.
- **Tests:** core 367 → 370: thrown batch with attempts left, thrown batch on the last attempt, 5xx batch (same key twice, no single sends); the old "falls back when the batch throws" test now covers a 4xx refusal with a thrown single send.
### 2026-12-09: merged into `worker`
- **Why:** the user chose to ship the email queue with the worker PR and close the `email-queue` branch. **Asked by:** the user.
- **Changed:** `email-queue` merged into `worker` (`3f8d30f`); #56 merged; the branch is deleted. The email queue now reaches `main` with #34. Its history continues in the worker entry.

### 2026-12-08: draft review PR #56 on `worker`
- **Why:** let the team lead review it while #34 waits. **Asked by:** the user, with the workflow change on `workflow-draft-stacked-prs`.
- **Changed:** no PR → draft #56, base `worker`, marked "do not merge into `worker`".

### 2026-12-08: email queue rebuilt on the worker's runners and main's email rules
- **Why:** step 3 of the worker plan; the queued emails need it. **Asked by:** the user (approved the plan and the stacked branch on `worker` #34).
- **Changed:** nothing queued emails before → `@laneta/core/email-queue` and the `email` consumer in the worker registry. Sender gains `statusCode` and `sendBatch`. Queue runner gains `rateLimitDelay` and `prefix`.
- **Commits:** `0589133` email-queue: BullMQ email queue in @laneta/core, consumer in apps/worker; `40df2af` email-queue: architecture - @laneta/core/email-queue, email consumer, rateLimitDelay
- **Files:** `packages/core/src/email-queue/{jobs,producer,processor,index}.ts` and tests, `packages/core/src/email/sender.ts`, `apps/worker/src/jobs/{email,queues,registry}.ts`, `apps/worker/src/jobs/{email,redis-jobs}.test.ts`, `apps/worker/vitest.config.ts`.
- **Tests:** core 276 → 303 (processor 20, producer 7); worker 33 → 43 (email consumer end to end 6, `isFinalAttempt`, registry, rate-limit pause and a plain failure through `rateLimitDelay`).
- **Checked:** `pnpm install --frozen-lockfile` (one `ioredis` copy), `pnpm lint`, `pnpm build` ✅; `pnpm test` core 303, api 254, redis 40, db 2, worker 43 ✅; worker suite 3 more runs in a row 43/43; the worker as a real process listed the `email` consumer in `/health` and exited 0 on SIGTERM.

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/email-queue/jobs.ts` | Queue name, job shapes, defaults |
| `packages/core/src/email-queue/producer.ts` | `enqueueEmail`, `enqueueEmailBulk`, no-Redis fallback |
| `packages/core/src/email-queue/processor.ts` | `processEmailJob`: sending and `EmailLog` |
| `packages/core/src/email/sender.ts` | `statusCode`, `sendBatch` |
| `apps/worker/src/jobs/email.ts` | `emailConsumer`, `isFinalAttempt` |
| `apps/worker/src/jobs/queues.ts` | `rateLimitDelay`, `prefix` |
| `apps/worker/src/jobs/registry.ts` | Registers the email consumer |
- Libraries: `bullmq` 5.81.6 added to `@laneta/core` (already in the worker).
- Commits, oldest first:
  - `0589133` 2026-12-08 email-queue: BullMQ email queue in @laneta/core, consumer in apps/worker
  - `40df2af` 2026-12-08 email-queue: architecture - @laneta/core/email-queue, email consumer, rateLimitDelay

## Verification
- Core (test database, fake sender): single send and its email fields; retryable failure with attempts left keeps `queued`; last attempt marks `failed`; non-retryable → `UnrecoverableError` at once; 429 rate limit keeps `queued` and throws `EmailRateLimitedError`; 429 quota fails; thrown errors; a retry that succeeds clears the error; webhook status kept (`delivered` + id filled in), never moved back to `failed`; campaign hook once per outcome; batch call and key, fallback per email on a 4xx refusal, a thrown or 5xx batch rethrown (rows `queued`, then `failed` on the last attempt, same key, no single sends), 429 on a batch, no batch API; producer defaults, per-job options, bulk, Redis unreachable, no-Redis direct send.
- Worker (real Redis + test database): enqueue → consumer → `sent`; batch in one call; 5xx retried with the row `queued` in between; last failure → `failed`; non-retryable fails after one send; a 429 pauses and sends without using an attempt (`attempts: 1`).

## Open issues & follow-ups
- Ships with #34: nothing left to do on this branch.
- Wire `onCampaignResult` when campaigns move.
- The first producers: hot-game and odds-movement alerts, reward delivered, campaigns.
- Not observed against the real Resend: the batch API's answer shape and a real 429.
