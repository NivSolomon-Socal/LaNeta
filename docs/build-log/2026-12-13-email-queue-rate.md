# Email queue rate: sized to Resend's rate limit

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `email-queue-rate` |
| **PR** | [#74](https://github.com/NivSolomon-Socal/LaNeta/pull/74) → `main` |
| **Dates** | started 2026-12-13 |
| **Last updated** | 2026-12-14 |
| **Last logged commit** | `05e25d9` email-queue: size the rate to Resend's documented limit, pause for retry-after |
| **Tests** | db 2, redis 40, sports 269, worker 134 (with `TEST_REDIS_URL`), core 417, api 414, all passing (2026-12-14) |
| **Depends on** | `worker` (#34, merged): the `email` queue and its consumer |

## Why
Every sender on the Resend team shares one rate limit: the `email` queue, campaign sends (`campaign` #71, its own queue) and direct sends from the API. The `email` queue's rate was a fixed 4 jobs a second, as in laneta-server, with no way to fit it to the team's limit, and a Resend 429 paused the whole queue for a fixed 60 s, so one throttled request held back every email behind it for a minute.

Resend's documentation (checked 2026-12-14, [rate limit](https://resend.com/docs/api-reference/rate-limit), [quotas and limits](https://resend.com/docs/knowledge-base/account-quotas-and-limits), [batch](https://resend.com/docs/api-reference/emails/send-batch-emails)): 10 requests per second per team by default, shared by all API keys, no burst allowance; raised on request through support; a 429 carries `retry-after` (seconds); a batch of up to 100 emails counts as one request. The first version of this branch assumed 2 per second; that was wrong, and is corrected below.

## Design
- `EMAIL_RATE_PER_SEC` (worker, optional): jobs per second of the `email` queue, decimals allowed (0.5 = one every 2 s). Default **5** of Resend's 10 per second: campaign sends take 1 (`CAMPAIGN_EMAIL_RATE_PER_SEC`, default 1 on #71) and direct sends from the API have the remaining 4. When Resend raises the team's limit, raise the variables and keep their sum under it.
- `@laneta/core/email-queue`: `DEFAULT_EMAIL_RATE_PER_SEC`, `emailRatePerSec(env)`, `rateLimiterFor(rate)`; `EMAIL_WORKER_LIMITER` (4/s) removed. Concurrency stays 2.
- `emailConsumer({ env })` builds its limiter from the env.
- 429 pause from Resend: the sender reads the `retry-after` header the SDK returns with an error into `SendFailure.retryAfterMs` (`retryAfterMsFrom`, `resendFailure`). `EmailRateLimitedError.retryAfterMs` is that value, 1 s without one (Resend's window is a second), kept within 1–60 s (`rateLimitPauseMs`). The queue still pauses without using an attempt. Quota 429s (`daily_quota_exceeded`, `monthly_quota_exceeded`) still fail for good: Resend doesn't lift them until the day or month ends.
- One-by-one fallback of a refused batch: its calls run inside one job, so the limiter doesn't pace them. A rate-limited email there waits `retry-after` and is tried again, `FALLBACK_RATE_LIMIT_TRIES` (4) tries in all, instead of failing on the first 429. `ProcessEmailDeps.sleep` lets tests skip the wait.
- Throughput at the defaults: 5 requests a second, so up to 500 emails a second for hot-game alerts (batches of up to 100) and 5 a second for single emails. The team's ceiling at Resend's default limit is 10 requests, up to 1,000 emails a second in full batches.

## Changelog
### 2026-12-14: limits from Resend's documentation
- **Why:** the first version assumed Resend allows 2 requests per second per account. The documentation says 10 per second per team, with a `retry-after` header on a 429. **Asked by:** the user ("fix the rate limit management according to the true info from Resend documentation").
- **Changed:** default `EMAIL_RATE_PER_SEC` 1 → 5; the 429 pause follows `retry-after` (1 s without it, 1–60 s) instead of a fixed 60 s; a rate-limited email in the one-by-one fallback is retried up to 4 times instead of failing. Files: `packages/core/src/email/sender.ts`, `packages/core/src/email-queue/{jobs,processor}.ts`, `apps/worker/src/jobs/email.ts`, tests in `email/retry.test.ts`, `email-queue/processor.test.ts`, `apps/worker/src/jobs/email.test.ts`; architecture doc, `MIGRATION.md`, build-log index.
- **Tests:** core 411 → 417, worker 133 → 134. `pnpm lint`, `pnpm test` (with `TEST_REDIS_URL`), `pnpm build` ✅.
- **Commit:** `05e25d9`.

### 2026-12-14: PR #74 opened
- **Why:** the user approved opening the PR into `main`. The branch was cut before `comments` merged; it merges into the current `main` without conflicts, and only `apps/worker/src/jobs/email.ts` (changed here) used the removed `EMAIL_WORKER_LIMITER`.

### 2026-12-13: first version
- **Why:** above. **Asked by:** the user ("fix the relevant issues in their branches").
- **Changed:** `packages/core/src/email-queue/jobs.ts`, `apps/worker/src/jobs/email.ts`, `apps/worker/src/jobs/email.test.ts` (rate tests: default, `2`, `0.5`, invalid, negative); architecture doc (env table, worker jobs), `MIGRATION.md`.
- **Tests:** worker 132 → 133. `pnpm lint`, `pnpm test` (with `TEST_REDIS_URL`), `pnpm build` ✅.
- **Commit:** `aecbfb3`.

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/email-queue/jobs.ts` | Default rate, env reader, limiter helper |
| `packages/core/src/email/sender.ts` | `retry-after` → `SendFailure.retryAfterMs` |
| `packages/core/src/email-queue/processor.ts` | Rate-limit pause length, fallback retries on a 429 |
| `apps/worker/src/jobs/email.ts` | Consumer limiter from `EMAIL_RATE_PER_SEC` |

### Commits
| Commit | Subject |
|---|---|
| `aecbfb3` | email-queue: worker rate from EMAIL_RATE_PER_SEC, default 1 per second |
| `20400c8` | email-queue-rate: build log, architecture and tracker |
| `d6fe78b` | email-queue-rate: build log and tracker - PR open |
| `05e25d9` | email-queue: size the rate to Resend's documented limit, pause for retry-after |

## Verification
2026-12-14, after the Resend-limits change: `pnpm lint` ✅; `TEST_REDIS_URL=redis://localhost:6379/15 pnpm test`: db 2, redis 40, sports 269, worker 134, core 417, api 414 ✅; `pnpm build` ✅.

2026-12-13, on `aecbfb3`: `pnpm lint` ✅; `TEST_REDIS_URL=redis://127.0.0.1:6379/15 pnpm test`: db 2, redis 40, sports 269, worker 133, core 411, api 414 ✅; `pnpm build` ✅.

## Open issues & follow-ups
- When `campaign` (#71) merges, its worker can use `rateLimiterFor` from here instead of its own `limiterFor`. Its docs describe the 429 pause as 60 s; once this is in `main` it follows `retry-after` (it uses `processEmailJob`), so those docs need updating then.
- Check the team's real limit at Resend settings → Usage before raising the rates.
