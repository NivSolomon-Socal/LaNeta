# Email queue rate: under Resend's per-account limit

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `email-queue-rate` |
| **PR** | [#74](https://github.com/NivSolomon-Socal/LaNeta/pull/74) → `main` |
| **Dates** | started 2026-12-13 |
| **Last updated** | 2026-12-14 |
| **Last logged commit** | `aecbfb3` email-queue: worker rate from EMAIL_RATE_PER_SEC, default 1 per second |
| **Tests** | db 2, redis 40, sports 269, worker 133 (with `TEST_REDIS_URL`), core 411, api 414, all passing (2026-12-13) |
| **Depends on** | `worker` (#34, merged): the `email` queue and its consumer |

## Why
The `email` queue's worker started up to 4 jobs a second, as laneta-server did. Each job is one Resend request (a batch job too), and Resend allows 2 requests per second per account by default, shared by every sender on that account. Every request over the limit came back 429, which pauses the whole queue for 60 s. Campaign sends (`campaign` #71) add their own queue on the same account, so the excess would grow. Found in the scan of the campaign code; the user asked to fix it on its own branch.

## Design
- `EMAIL_RATE_PER_SEC` (worker, optional): jobs per second of the `email` queue, decimals allowed (0.5 = one every 2 s). Default **1**: half of Resend's default limit, leaving the other half for campaign sends (`CAMPAIGN_EMAIL_RATE_PER_SEC`, default 1 on #71) and direct sends from the API. Raise both when Resend raises the account limit; keep their sum under it.
- `@laneta/core/email-queue`: `DEFAULT_EMAIL_RATE_PER_SEC`, `emailRatePerSec(env)`, `rateLimiterFor(rate)`; `EMAIL_WORKER_LIMITER` (4/s) removed. Concurrency stays 2.
- `emailConsumer({ env })` builds its limiter from the env. A 429 still pauses the queue 60 s without using an attempt.
- Throughput: hot-game alerts go out in batches of up to 100 emails per job, so 1 job a second is still up to 100 emails a second for them.

## Changelog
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
| `apps/worker/src/jobs/email.ts` | Consumer limiter from `EMAIL_RATE_PER_SEC` |

### Commits
| Commit | Subject |
|---|---|
| `aecbfb3` | email-queue: worker rate from EMAIL_RATE_PER_SEC, default 1 per second |

## Verification
2026-12-13, on `aecbfb3`: `pnpm lint` ✅; `TEST_REDIS_URL=redis://127.0.0.1:6379/15 pnpm test`: db 2, redis 40, sports 269, worker 133, core 411, api 414 ✅; `pnpm build` ✅.

## Open issues & follow-ups
- When `campaign` (#71) merges, its worker can use `rateLimiterFor` from here instead of its own `limiterFor`.
