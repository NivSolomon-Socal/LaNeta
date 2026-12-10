# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-09, branch `worker` (based on `main` at `fcaec38`), with `email-queue`, `hot-game-alerts` and `odds-jobs` merged in.

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET`/`PATCH /api/user/me`, `POST /api/user/onboarding`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`, `POST /api/unsubscribe`, `POST /api/webhooks/clerk`, `POST /api/webhooks/resend`; wrappers `withAuth`, `withRole`, `withApiKey`, `withRateLimit`; general rate limit on `/api/*` (`proxy.ts`) | sports, top events, rewards, watchlist, comments, support, all admin routes, other webhooks; `withErrors` |
| `packages/db` | Prisma schema (32 models, 25 enums), 32 migrations, subscription seed, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `profile`, `email` (signup emails, unsubscribe), `email-events` (Resend delivery events), `email-queue` (BullMQ email queue), `hot-games` (hot-game alerts), `odds-watchlist` (odds movement alerts), `realtime` (publish live events, presence reads) | everything else |
| `packages/redis` | Redis client, cache, rate limiter (Redis and in-memory) | — |
| `apps/worker` | Socket.io server (Redis adapter, Clerk-verified), presence, `/health`; cron runner (node-cron, Redis lock) and BullMQ consumer runner; the `email` queue consumer; the `hot-game-alerts` and `odds-watchlist` cron jobs | the other jobs themselves (schedulers, moderation consumer) |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | — | all |
| `packages/types` | Socket event contracts, room names | API request/response types |
| `packages/markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL, Redis (API cache and rate limits; worker socket adapter, presence, cron locks, BullMQ) | — |
| Deployment / CI | none in repo | Railway services, Cloudflare, GitHub Actions, Sentry, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · onboarding · Clerk + Resend webhooks<br/>proxy.ts: rate limit /api/*]
      WORKER[apps/worker<br/>Node · Socket.io · :4100<br/>Clerk-verified · presence · /health<br/>cron runner · BullMQ consumers<br/>hot-game alerts Mon/Thu 09:00]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · profile · email · email-events · email-queue · hot-games · odds-watchlist · realtime]
      TYPES[@laneta/types<br/>socket events · rooms]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
      REDISPKG[@laneta/redis<br/>ioredis 5.11 · cache · rate limiter]
    end
  end

  FE[Frontends<br/>still the old apps] -- REST · Clerk Bearer --> API
  CLERK[Clerk] -. signed webhook · Svix .-> API
  API -- verifyToken · users API --> CLERK
  RESEND[Resend] -. signed webhook · Svix .-> API

  API --> CORE
  API --> DB
  CORE --> DB
  DB -- SQL --> PG[(PostgreSQL)]
  CORE -- emails.send · idempotency key --> RESEND[Resend]
  API --> REDISPKG
  REDISPKG -- RESP --> REDIS[(Redis)]

  CORE -- publish live events --> REDIS[(Redis)]
  REDIS -- Socket.io adapter --> WORKER
  WORKER --> TYPES
  CORE --> TYPES
  WORKER --> DB
  WORKER -- verifyToken --> CLERK
  WORKER --> REDISPKG
  CORE --> REDISPKG
  FE -. Socket.io · Clerk token .-> WORKER
  WORKER -- GET /api/top-events · X-API-Key --> API
```

## Tooling

| | |
|---|---|
| Package manager | pnpm 10.34.9, workspaces `apps/*`, `packages/*` |
| Build orchestration | Turborepo 2.11. Tasks: `db:generate` (cached on `schema.prisma`), `build`, `dev`, `lint`, `test`; all depend on `db:generate` first |
| Node | `>=20.9.0` |
| TypeScript | 6.0.3, shared `tsconfig.base.json` (ES2022, `moduleResolution: Bundler`, `strict`, `noUncheckedIndexedAccess`, `noEmit`) |
| Lint | `tsc --noEmit` per workspace (no ESLint yet) |
| Tests | Vitest 5 per workspace; DB tests run migrations against `TEST_DATABASE_URL` (its name must contain `test`). |
| Packages | Consumed as TypeScript source (`exports` → `./src/*.ts`); no build step |
| Claude workflow | `.claude/` skills (`/migrate`, `/next`, `/verify`, `/pr-check`, `/build-log`, `/architecture`, …), hooks, `docs/build-log/`, `docs/architecture/` |

## apps/api

Next.js **16.4.6**, React 19, route handlers under `app/api/`. Dev and start on port **4000**. `reactStrictMode`, `poweredByHeader: false`. Depends on `@laneta/core`, `@laneta/db`, `@laneta/redis`, `@clerk/backend` 3.34, `svix` 2.11 (Resend webhook signatures).

### Route wrappers (`lib/auth.ts`)

Per-route wrappers on the Node runtime (not edge middleware), replacing the old `requireAuthentication` + `attachUser` + `requireRole` + `allowInternalApiKey`.

| Wrapper | Behavior |
|---|---|
| `withAuth(handler, { allowApiKey?, allowMissingUser? })` | Verifies `Authorization: Bearer` with `@clerk/backend` `verifyToken`: locally with `CLERK_JWT_KEY` when set, else through `CLERK_SECRET_KEY`; checks `azp` against `CLERK_AUTHORIZED_PARTIES`. Loads the user through `@laneta/core/users`. 401 for no/invalid token, missing user, or `status !== ACTIVE` (deleted); 403 if banned. Passes an `AuthContext`: `user`, `pending` (signed in, no DB row yet) or `internal` |
| `withRole(roles, handler, { allowApiKey? })` | `withAuth` + role check (403) |
| `withApiKey(handler)` | Internal only: timing-safe `X-API-Key` vs `INTERNAL_API_KEY` |

### Rate limits (`lib/rate-limit.ts`, `proxy.ts`)

| Policy | Limit | Applied |
|---|---|---|
| `general` | 100/min per IP | Every `/api/*` route in `proxy.ts`, except `/api/webhooks/*`, `/api/health` and requests with a valid `X-API-Key` |
| `sensitive` | 10/min | `PATCH /api/user/me`, per user (`checkRateLimit` with `user:<id>`, after auth); other routes with `withRateLimit` |
| `strict` | 2/hour | Per route with `withRateLimit` |

- `withRateLimit(handler, policy, { key? })` wraps any handler; `key` lets a route count by user (`user:<id>`) instead of IP. Over the limit: `429 { success: false, error, retryAfter }` with `Retry-After`; `X-RateLimit-Limit` / `-Remaining` on every counted response.
- Counted in Redis (shared by all instances) when `REDIS_URL` is set; in process otherwise, and also while Redis is down, so limits never switch off. `RATE_LIMIT_ENABLED=false` turns them off.
- **Client IP:** in production only `X-Real-IP` (set by Railway's edge); `X-Forwarded-For` is ignored there because clients can write it. Outside production the last `X-Forwarded-For` entry is a fallback. Only values `net.isIP` accepts count; IPv4-mapped IPv6 counts as IPv4, other IPv6 by /64. Requests without a valid IP share one `ip:unknown` limit in production and aren't counted elsewhere.
- `lib/api-key.ts`: the timing-safe `X-API-Key` check, shared by `withApiKey` and the proxy.

Errors use `{ success: false, error }` (`lib/http.ts`), matching the old server so the existing frontends keep working. `lib/clerk.ts` maps Clerk users to `@laneta/core/users` inputs; the Clerk webhook reads each user's current data from Clerk (`currentClerkUser`) instead of the event payload, so delivery order doesn't matter. Every Clerk API call goes through `withClerkRetry`: up to 3 tries on 429, 5xx or a network failure (200ms, then 1s, or a 429's `Retry-After` up to 2s; longer gives up at once). An optional `deadlineMs` limits the whole call: past it, `ClerkDeadlineError` and no new try (the SDK can't cancel a request already sent); a retry starts only with at least `minTryMs` (default 1s) left.

### Routes

| Route | Access | Does | Core |
|---|---|---|---|
| `GET /api/health` | Public | `SELECT 1` through Prisma and a Redis `PING`. `200 { status: "ok", db: "ok", redis }` (`redis`: `ok` / `down` / `disabled`, never fails the check) or `503 degraded` when the DB is down | — |
| `GET /api/user/me` | Signed in | The user's profile (`{ success, user }`). If the `user.created` webhook hasn't arrived yet, creates the user from Clerk data or links an existing `ACTIVE` row with the same email (409 if that email belongs to another live Clerk account); re-checks the ban after linking. When it creates the user, it sends the signup emails, waiting at most 3s for them | `users`, `email` |
| `PATCH /api/user/me` | Signed in; `sensitive` limit per user | Updates any subset of name, phone (`phoneCountry`, can't be removed), time zone, language, brands, amount, minutes, alerts and email preferences in one short transaction; creates a missing preferences row with `promotions` off. A name change goes to Clerk first, through `withClerkRetry` limited to 5s, and the transaction opens only after Clerk accepts it, so no row lock or database connection is held during the Clerk call. Clerk refuses the name (400/422) → 400 with Clerk's message, nothing saved. Clerk fails → 502, nothing saved. Clerk doesn't answer in time → 502, nothing saved in the database; the name may still change through the `user.updated` webhook (retrying is safe). Clerk accepts but the database write fails (rare) → 500; the webhook syncs the name, the other fields aren't saved (retrying is safe). `phoneCountry` without `phoneNumber` is ignored; a lone unknown time zone answers 200 with nothing saved. 404 no user row, 400 `Validation failed` with `details`, 429 over the limit | `profile` |
| `PATCH /api/user/tracking` | Signed in | First-touch affiliate attribution: `clickId`, `network`, `area` (→ `referredBy`) each set only while empty (NULL or `''`), in one `COALESCE(NULLIF(…))` update | `profile` |
| `POST /api/user/alerts/toggle` | Signed in | Flips `alerts` in one statement (creates the preferences row with alerts off) and returns the new value | `profile` |
| `GET /api/user/subscription` | Signed in | Subscription status | — |
| `POST /api/user/onboarding` | Signed in | Saves the onboarding answers with a **required** E.164 phone number and marks onboarding complete, atomically. 404 no user, 400 already completed, 400 `Validation failed` with `details`. `amountToBet` optional, default 100 | `onboarding` |
| `POST /api/unsubscribe` | Public, signed link token (`UNSUBSCRIBE_SECRET`) | The link in every email's footer (via the client's `/unsubscribe` page). Body `{ uid, token }`; token = laneta-server's hex HMAC-SHA256 of the user id. Turns off `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions` (`oddsAlerts` stays, as before); creates the preferences row if missing. 400 missing / non-string fields or non-JSON body, 403 invalid token, 404 unknown or `DELETED` user, 200 `{ success: true }`, 500 on errors (incl. no secret). General rate limit applies | `email` |
| `POST /api/webhooks/clerk` | Signed webhook (Svix, `CLERK_WEBHOOK_SECRET`) | `user.created` / `user.updated` / `user.deleted` keep `User` in sync, from the user Clerk has now (not the payload); a `user.updated` that finds no row creates it. Whichever event creates the row sends the signup emails (welcome + team notification), waiting at most 3s (`SIGNUP_EMAIL_WAIT_MS`) before answering; what is still sending finishes in the background. An email failure never fails the webhook. `user.deleted` is a **soft delete**: the row stays as `DELETED` with its details, onboarding is reset, the user's comments become `removed`, and everything else the user owns is deleted. Known unfixable cases answer 200; other errors 500 so Svix retries. Idempotent | `users`, `email` |
| `POST /api/webhooks/resend` | Signed webhook (Svix, `RESEND_WEBHOOK_SECRET`) | Delivery events → `EmailLog` (found by `resendMessageId`, or the `email_log_id` tag, backfilled): `sent`, `delivered`, `bounced`, `failed`, `complained` set the status (only forward), `delivered`/`opened`/`clicked` set the first `deliveredAt`/`openedAt`/`clickedAt`. A hard (`Permanent`) bounce or complaint turns off all the user's email preferences. 400 bad/missing signature, 500 unexpected error (Resend retries), 200 `{ received: true }` (+ `skipped`). Idempotent. Deliveries are deduplicated by `svix-id` in Redis (`lib/webhook-dedup.ts`: claimed as `processing` for 5 min, `done` for 24h once handled, released on a 500). A repeat of a handled delivery answers 200 `skipped: "duplicate"`; a repeat while the first attempt is still running answers 409 so Resend retries later; without Redis every delivery is handled | `email-events` |

Deferred to later features: the testimonial email (24h after signup; will use Resend `scheduledAt`, QStash is not used), campaign counters and admin socket events on email events, PostHog events (`user_logged_in`, `onboarding_completed`, `user_profile_updated`, `alerts_toggled`, `affiliate_tracking_saved`), the organic affiliate click fallback, referral processing, the `user:created` admin socket event.

## apps/worker

Plain Node + TypeScript (run with `tsx`; `build` is a type check). Port **4100** (`PORT`). Always-on, one replica for now. Depends on `@laneta/core`, `@laneta/db`, `@laneta/redis`, `@laneta/types`, `@clerk/backend`, `socket.io` 4.8, `@socket.io/redis-adapter`, `node-cron` **4.6.0**, `bullmq` **5.81.6** (pins `ioredis` 5.11.1, the repo's only copy). Replaces `services/socketService.js` of the old server, the start/stop plumbing of its schedulers and queue workers, its email worker, and the alert half of `topEventsScheduler`; the other jobs are not here yet.

- **Redis connections** (`src/index.ts`): a blocking `@laneta/redis` client (`{ blocking: true }`) for the Socket.io adapter and presence (duplicated for pub/sub), one blocking client per BullMQ consumer, and the shared fail-fast client for cron locks and `@laneta/core/realtime`.
- **`src/server.ts`** `createWorkerServer(deps)`: HTTP server with `GET /health` and Socket.io at `/socket.io` (`polling` + `websocket`) on the Redis adapter. Dependencies (Redis, token verifier, role lookup) are injected, so tests run it without Clerk or Postgres.
- **Auth:** the handshake needs `auth.token`; the Clerk user id comes from the verified token (`src/auth.ts`, same key rules as `apps/api`), never from a client-sent `clerkId`. Without a valid token the connection is refused.
- **Rooms and events:** every socket joins `user:<clerkId>`. Client events: `ping` (→ `pong`), `subscribe:alerts` / `unsubscribe:alerts` (`alerts:sports`), `join:comments` / `leave:comments` (`comments:<eventId>`), `join:admin` (only `admin` and `superadmin` roles, answered with `admin:joined`). Sends `connected` on connect.
- **On connect:** `User.lastSignedInAt` is updated with `updateMany` (the row may not exist yet while signup syncs from Clerk).
- **Presence:** Redis sorted set `presence:sockets` (member `<clerkId>|<socketId>`, score = expiry, TTL 60 s). The worker refreshes its live sockets every 20 s and removes them on disconnect and on shutdown, so a crashed worker's users go offline within a minute.
- **`GET /health`:** `{ status, redis, jobs, timestamp }`; `jobs` lists each cron job (schedule, time zone, running, next run, last start/finish/duration/outcome/error, runs, failures, skips) and each queue consumer (concurrency, completed, failed, last error). **503** with `status: "degraded"` when Redis doesn't answer, since the worker can do nothing without it.
- **Presence heartbeat** pauses while Redis is down, instead of queueing writes on the blocking client.
- **Shutdown** (SIGTERM/SIGINT): stop scheduling and wait up to 10 s for cron runs in progress, stop taking queue jobs and wait up to 10 s for active ones, remove presence and close Socket.io, then close the Redis connections and Prisma. Exits by itself after 28 s (Railway kills at 30 s).

### Background jobs (`src/jobs/`)

| File | Contents |
|---|---|
| `cron.ts` | `createCronRunner({ jobs, lock })` → `start`, `stop(timeoutMs)`, `runNow(name)`, `status()`. A `CronJob` is `{ name, schedule, run, timezone?, runOnStart?, lockTtlMs? }`; `run` receives `{ trigger: "start" | "schedule" | "manual" }`. Time zone defaults to `America/Mexico_City` (laneta-server's). A run is skipped (`skipped:running`) while the previous one is going, `skipped:locked` while another process holds `lock:cron:<name>`, `skipped:lock-error` when Redis is unreachable, `skipped:stopping` during shutdown. A failed run is logged and recorded; it doesn't stop the schedule. Names, cron expressions and time zones are checked at startup |
| `lock.ts` | `redisLock(client)`: `SET lock:cron:<name> <token> NX PX <ttl>` (default TTL 15 min), released by a compare-and-delete script so an expired lease taken over by another process isn't deleted. `memoryLock()` for tests |
| `queues.ts` | `createQueueConsumers({ consumers, connection, prefix? })` → `start`, `close(timeoutMs)`, `status()`. A `QueueConsumer` is `{ queue, process, concurrency?, limiter?, rateLimitDelay? }`, one BullMQ `Worker` each. Retries follow each job's own `attempts`/`backoff`, set by the producer. `rateLimitDelay(error)` returning ms pauses the whole queue (`Queue#rateLimit`) and retries the job without counting an attempt; it needs `limiter`. Queue names may not contain `:` |
| `email.ts` | `emailConsumer(deps?)`: the `email` queue (laneta-server's `emailWorker.js`): concurrency 2, at most 4 jobs/s, `processEmailJob` with `finalAttempt` from the job's attempts, 60 s queue pause on a Resend 429 rate limit. `isFinalAttempt(job)` |
| `hot-game-alerts.ts` | `hotGameAlertsJob(deps?)`: cron `0 9 * * 1,4` (Monday and Thursday 09:00 Mexico City, laneta-server's real schedule), `runOnStart`. `fetchHotGames`: `GET <API_URL>/api/top-events?days=7&odds=false` with `x-api-key: INTERNAL_API_KEY`, 90 s timeout; any failure fails the run, with an error naming the URL and the reason (`… failed: fetch failed (ECONNREFUSED)`, `… no answer within 90 s`, `… answered 503: …`). Then `runHotGameAlerts` (`@laneta/core/hot-games`; startup runs never email) and `emitToAdmins("scheduler:completed", { scheduler: "topEvents", success, vendor, stats })` |
| `odds-watchlist.ts` | `oddsWatchlistJob(deps?)`: cron `*/30 * * * *` (every 30 minutes, Mexico City, laneta-server's), not on start. `fetchEventOdds`: `GET <API_URL>/api/sports/event/<id>/odds?marketType=` with `x-api-key: INTERNAL_API_KEY`, 30 s timeout; a 404 throws `OddsEventNotFoundError` (the event left the feed), any other failure an error naming the URL and status. Runs `runOddsWatchlist` (`@laneta/core/odds-watchlist`), then `emitToAdmins("watchlist:updated", { eventsChecked, selectionsWatched, notificationsSent, duration })` when something was watched; a run where every checkable event failed throws, so `/health` shows it |
| `registry.ts` | `buildCronJobs(env)` / `cronJobs` (`hotGameAlertsJob()` and `oddsWatchlistJob()` only when `API_URL` is set; otherwise logged and skipped) and `queueConsumers` (`emailConsumer()`). The branch that ports a functionality adds its job here |

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`, `resend` 6.42. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError`. Internal: field rules shared by onboarding and profile (phone normalisation against `phoneCountry`, time zone, amount, minutes, email preferences, brand list) |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding` |
| `@laneta/core/profile` | `validateProfileUpdate`, `updateProfile` (one transaction, database writes only), `clerkNameUpdate`, `validateTracking`, `saveTracking`, `toggleAlerts` |
| `@laneta/core/email` | `sendSignupEmails` (never throws; optional `waitMs` cutoff, later emails reported `"pending"`), `sendWelcomeEmail` (writes `EmailLog` queued → sent / failed, only while the row is still `queued`, so a status the Resend webhook recorded first is kept; retries network, timeout, 5xx and rate-limit failures: 3 attempts of 5s max, ~1s/~3s backoff, same row and idempotency key), `SIGNUP_EMAIL_WAIT_MS`, `DEFAULT_RETRY`, `sendNewUserAdminNotification` (one attempt, 5s max), `EmailSender` (Resend by default, replaceable in tests; `sendBatch` for Resend's batch API; failures carry `retryable` and Resend's `statusCode`), `EmailSendError`, `EmailConfigError`, `unsubscribeUser` (token check, `ACTIVE` users only, upserts preferences; `invalid_token` / `not_found` / `unsubscribed`), `UNSUBSCRIBE_PREFERENCES`. Internal: laneta-server's templates and layout, `EmailTemplate` subject overrides, HMAC unsubscribe tokens (same as laneta-server). Idempotency keys `welcome:<userId>`, `admin_new_user:<userId>` |
| `@laneta/core/email-events` | `applyResendEmailEvent` (zod-checked payload → `applied` / `skipped` / `ignored`; conditional writes, safe to repeat) |
| `@laneta/core/email-queue` | BullMQ `email` queue (laneta-server `emailQueue.js` / `emailWorker.js`). Producer: `enqueueEmail(job, opts?)`, `enqueueEmailBulk(jobs)` on the shared `@laneta/redis` client, job `send-email`, defaults 3 attempts, exponential backoff from 5 s, completed kept 7 days, failed 30; without `REDIS_URL` the job is processed right away (failures returned, not thrown); Redis set but unreachable for 3 s → `EmailQueueUnavailableError`. `setEmailQueue`, `createEmailQueue`, `closeEmailQueue`. Job data: one email `{ emailLogId, to, subject, html, headers?, tags?, campaignId? }` (the caller creates the `queued` EmailLog and renders the HTML) or `{ batch: [...] }`. `processEmailJob(data, deps)`: idempotency key `email:<emailLogId>` (batch: sorted ids, SHA-256 above 256 chars); one Resend batch call, falling back to one call per email; `EmailLog` writes only while the row is `queued` (a webhook status is never moved back; a webhook that got there first keeps its status and gets the id and `sentAt` filled in); a retryable failure with attempts left records only `errorMessage`, the last attempt or a non-retryable error sets `failed` (`UnrecoverableError`, no retry); a 429 rate limit throws `EmailRateLimitedError` (60 s); `onCampaignResult` hook once per outcome (TODO until campaigns). No producer calls it yet |
| `@laneta/core/hot-games` | Hot-game alerts (laneta-server `topEventsScheduler` alert half, `sendHotGameAlertBurst`). `runHotGameAlerts({ games, store, startup?, send? })`: a startup run with nothing recorded records the listed games without emailing (`seeded`), a startup run after that does nothing (`skipped`), any other run (also the first, if the startup run never recorded) uses `selectNewHotGames` (not alerted, 3-7 UTC calendar days out, top 10 by `excitement_score`), records them, then sends (`alerted`). `redisAlertedGamesStore(redis, vendor)`: sorted set `hot-games:alerted:<vendor>` (id → start time, pruned a day after start) and marker `hot-games:alerted:<vendor>:seeded`; `memoryAlertedGamesStore()` for tests. `sendHotGameAlertBurst(games, deps)`: `ACTIVE` users with `alerts` + `sportsAlerts`, subject via `resolveSubject("hot_game_alert")` ("Alerta: <name>" / "<n> Juegos Calientes"), one `queued` `EmailLog` each (`createMany`), `enqueueEmail({ batch })` per 100 with unsubscribe headers; rows of batches that can't be queued are marked `failed`. `hotGameAlertContent` (laneta-server's template; shared helpers `ctaButtonHero`, `confidenceBar` in `email/html.ts`) |
| `@laneta/core/odds-watchlist` | Odds movement alerts (laneta-server `oddsWatchlistScheduler`). `runOddsWatchlist({ fetchOdds, … })`: reads `WatchlistItem`s of `ACTIVE` users whose game hasn't started (at most 5,000), fetches each event's odds once (3 at a time) for the market type of its sport (`marketTypeFor`: FOOT MRES, BASK H2HT, BASE HHTT, TENN HTOH, AMFO H2HT, POLI MRES, ESPS MRES, BOXI MREP, anything else MRES; all but BASE and POLI checked against the live feed on 2026-12-09), saves an `OddsSnapshot`, and compares it with the previous one (`detectMovement`: a change of 0.15 or more in the decimal price, or a crossing of the user's `targetOdds`, the target winning; Spanish wording as laneta-server). Users with `oddsAlerts` off are skipped. Every move gets a socket `notification` (`type: odds_movement`); users who are offline (Redis presence) also get one `sendOddsMovementEmail` listing all their moves, at most once per `emailMinIntervalMs` (default 3 h) through the email gate (`email-gate.ts`: the moves of the runs in between are kept and combined into the next email, from the price in the user's last email to the newest; moves that net out below the threshold aren't emailed; keys `odds-watchlist:email-sent:<userId>` and `odds-watchlist:pending:<userId>` in Redis, in process without `REDIS_URL`), and not at all when `emailsEnabled` is false. Then deletes snapshots older than 24 h and items 24 h after kick-off, even when nothing is watched. `extractSelections(body, marketType)` reads the sports service's answer (the vendor feed under `data`, `Sport → SBClass → SBType → Ev → Mkt → Seln → Price.dec_prc`; the service returns every market of the event whatever type is asked, so it takes the first market whose `mkt_sort` is the sport's type, else the first with prices). Stats: events checked, failed (`eventsFailed`), no longer in the feed (`eventsGone`, a 404), `allFailed`. `sendOddsMovementEmail(user, movements, deps)`: one single job per user on the email queue (so it retries), subject via `resolveSubject("odds_movement_alert")` ("🎯 Objetivo alcanzado: <selection>" / "Cuota en movimiento: <selection>" / "<n> cuotas en movimiento"), `EmailLog` (`queued`, marked failed when it can't be queued), unsubscribe headers, link to `<APP_BASE_URL>/profile`; laneta-server's version never sent (undeclared `API_BASE_URL`) |
| `@laneta/core/realtime` | Publishing side of live events: `emitToUser`, `emitToRoom`, `emitToAdmins`, `emitToAll` (typed by `@laneta/types`, delivered by the worker through Redis; they never throw and do nothing without `REDIS_URL`), and presence reads `isUserOnline`, `getOnlineUserIds`, `getOnlineUsersCount`, `getUserSocketCount`, `getConnectionCount` (all open sockets, the old `totalConnections`). Uses the shared `@laneta/redis` client and `@socket.io/redis-emitter`; its publish is wrapped because the emitter drops the promise, so a Redis outage would otherwise be an unhandled rejection. |

### @laneta/types

Shared by the API, the worker and the browsers: `ServerEventPayloads` / `ServerToClientEvents` (the 24 events the server sends), `ClientToServerEvents`, and `rooms` (the one place room names are spelled). Only `rooms` exists at runtime.

### @laneta/redis

`ioredis` **5.11.1**; no dependency on Next.js, Prisma or core. Exports from `.`:

| Export | Contents |
|---|---|
| Client | `createRedisClient` (fail-fast by default; `{ blocking: true }` for BullMQ and the Socket.io adapter: `maxRetriesPerRequest: null`, no command timeout, keeps queueing during an outage), `getSharedRedisClient` (null without `REDIS_URL`), `closeSharedRedisClient`, `isRedisReady`, `waitForRedis` (≤1 s, only while the first connection opens), `pingRedis`. Reconnects forever in the background |
| `Cache` | `RedisCache`, `MemoryCache`; on Redis errors the value loads from the source |
| `RateLimiter` | `RedisRateLimiter` (atomic, falls back to in-process counts while Redis is down), `MemoryRateLimiter` (sweeps expired windows) |

Tests run against a real local Redis in DB 15 and refuse any other DB.

### @laneta/db

- Prisma **7.10.1**, generator `prisma-client` → `src/generated/prisma`, preview feature `partialIndexes`, provider `postgresql`.
- `src/client.ts`: `PrismaPg` adapter; one client reused across Next.js hot reloads; the exported `prisma` is a lazy proxy, so importing during a build without `DATABASE_URL` doesn't throw. `createPrismaClient()` for explicit clients.
- Exports: `.`, `./testing` (test-DB helpers for other workspaces), `./testing/global-setup`.
- Scripts: `db:generate`, `db:migrate`, `db:deploy`, `db:seed` (subscription rows, `prisma/seed.ts`), `db:studio`.
- **32 models, 25 enums, 32 migrations.** The first 23 are the old server's migrations, unchanged; then:

| Migration | Change |
|---|---|
| `20260922090000_add_user_clickid_index` | Index on `User.clickId` |
| `20261203090000_remove_reports_support` | Drops `Report`, `SupportTicket`, `SupportMessage` and their enums |
| `20261203120000_add_user_status` | `User.status` (`ACTIVE` / `DELETED`) for soft delete |
| `20261203130000_points_and_price_to_decimal` | Points `Decimal(12,2)`, price `Decimal(10,2)` |
| `20261203140000_user_links_and_citext_email` | Foreign keys on Tremendous user/admin ids and `TelegramUser.userId`; `User.email` is `citext` |
| `20261203150000_email_unique_for_active_users` | Email unique among `ACTIVE` users only (partial unique index) |
| `20261203160000_add_user_phone_number` | `User.phoneNumber` |
| `20261206120000_amount_to_bet_default_100` | `UserPreferences.amountToBet` defaults to 100 |
| `20261209120000_remove_daily_stats` | Drops `DailyStats` and `TelegramDailyStats` (and their rows): the daily stats snapshots are not part of the new system (user's decision) |

Every query by email must filter on `status`.

| Domain | Models |
|---|---|
| Users | `User`, `UserPreferences`, `Subscription` |
| Email & campaigns | `EmailLog`, `EmailTemplate`, `Campaign`, `CampaignStep`, `CampaignRecipient`, `Segment` |
| Admin | `AuditLog` |
| Comments | `Comment`, `CommentLike`, `CommentReport`, `BannedWord`, `CommentBan` |
| Watchlist / odds | `WatchlistItem`, `OddsSnapshot` |
| Rewards | `RewardTask`, `PointTransaction`, `UserPoints`, `RewardStation`, `UserStation`, `TremendousOrder`, `TremendousWebhookEvent`, `ReferralCode`, `SocialFollowClaim`, `UserPostSubmission` |
| Telegram | `TelegramUser`, `TelegramWatchlistItem`, `BotClick`, `TelegramChannel`, `ChannelPost` |

## Data stores

| Store | Status | Used by |
|---|---|---|
| PostgreSQL | In use (local `laneta_dev` / `laneta_test`) | `@laneta/db` |
| Redis | In use when `REDIS_URL` is set: `@laneta/redis` (API rate limits, cache, Resend webhook dedup `webhook:svix:<id>`; optional, the API works without it), the worker and `@laneta/core/realtime` (Socket.io adapter and pub/sub, presence `presence:sockets`, cron locks `lock:cron:<name>`, BullMQ queues under `bull:<queue>:*`, alerted hot games `hot-games:alerted:<vendor>` and `:seeded`; required by the worker) | `@laneta/redis`, `apps/worker`, `@laneta/core` |

## External services

| Service | Status | Used for |
|---|---|---|
| Clerk | In use | Token verification, users API, `user.*` webhooks |
| Resend | In use (`@laneta/core/email`, `@laneta/core/email-queue`, `/api/webhooks/resend`) | Welcome email and new-signup notification; queued emails from the worker (single and batch API); delivery events update `EmailLog` |
| QStash | **Not used** | laneta-server used it only to delay the testimonial email; Resend `scheduledAt` replaces it |
| Sportsbooks / sports service, Tremendous, Genius, Chatbase, OpenAI, Perplexity, PostHog, Telegram, Sentry | Not yet | — |

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | api, db | PostgreSQL |
| `TEST_DATABASE_URL` | db (tests) | Test database; name must contain `test` |
| `CLERK_SECRET_KEY` | api, worker | Clerk API; token verification when no JWT key |
| `CLERK_JWT_KEY` | api, worker | Optional: verify session tokens locally |
| `CLERK_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/clerk` |
| `CLERK_AUTHORIZED_PARTIES` | api, worker | Allowed `azp` origins, comma-separated |
| `INTERNAL_API_KEY` | api, worker | `X-API-Key` for internal callers; also skips the general rate limit. The worker sends it to `/api/top-events` and `/api/sports/event/:id/odds` |
| `API_URL` | worker | The API's (internal) base URL, for `GET /api/top-events` and `GET /api/sports/event/:id/odds`; without it the hot-game alert and odds watchlist jobs aren't scheduled |
| `ODDS_MOVEMENT_EMAILS` | worker | `on` (default) or `off`: the odds email to offline users. Off: none is sent or kept; online users still get the live event. Another value fails the odds job run |
| `ODDS_EMAIL_MIN_HOURS` | worker | At most one odds email per user this often, default `3`, decimals allowed. A value that isn't a number above 0 fails the odds job run |
| `RESEND_API_KEY` | api, worker | Resend; without it signup emails and queued emails fail and are logged |
| `UNSUBSCRIBE_SECRET` | api, worker | Signs and checks unsubscribe links; required for user emails and `POST /api/unsubscribe` (no fallback). Must be laneta-server's value so old links keep working |
| `ADMIN_NOTIFY_EMAILS` | api | New-signup notification recipients, comma-separated; empty: not sent |
| `EMAIL_FROM`, `EMAIL_REPLY_TO` | api, worker | Optional sender overrides |
| `CLIENT_URL`, `APP_BASE_URL`, `ADMIN_BASE_URL` | api, worker (`CLIENT_URL`: hot-game alert links) | Optional link bases in emails (`/unsubscribe`, app, admin) |
| `EMAIL_LOGO_URL`, `FOUNDER_PHOTO_URL` | api, worker (logo) | Optional images in emails |
| `RESEND_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/resend` |
| `REDIS_URL` | api, redis, worker (required), core (realtime publish; without it emits do nothing) | Redis for rate limits, the cache, webhook dedup and realtime; optional for the API |
| `RATE_LIMIT_ENABLED` | api | `false` turns rate limits off |
| `PORT` | worker | Port, default 4100 |
| `CORS_ORIGINS` | worker | Allowed browser origins, comma-separated; empty allows any (development) |
| `TEST_REDIS_URL` | redis, worker (tests) | Test Redis; the redis package's tests require DB 15; without it the worker's end-to-end socket tests are skipped |

## Deployment and CI

Nothing in the repo yet: no Dockerfiles, Railway config or GitHub Actions. Production still runs the old system ([legacy-architecture.md](legacy-architecture.md)).

## In flight (open PRs)

Built on their branches, not in `main` yet. Each branch's own copy of this file describes its additions.

| PR | Branch | Adds |
|---|---|---|
| #10 | `sports` | `@laneta/sports` (provider contract, vendor registry, sports-service client), `/api/sports/*`, `GET /api/top-events` |
| #28 | `watchlist` | `GET`/`POST /api/watchlist`, `PATCH`/`DELETE /api/watchlist/:eventId/:selectionName` |
| #30 | `errors` | Sentry error reporting, `withErrors`, JSON 404 for unknown `/api` paths |
| #32 | `rewards-points-core` | Single points writer, stations, referrals, social tasks, 11 `/api/rewards` routes |
| #33 | `admin-core` | Admin users, role, ban, preferences, soft delete, stats, audit log, search |
| #57 | `comments` | 7 comment routes, whole-word banned-word filter, likes, reports, replies |

## Gaps against the target

| Target piece | Status |
|---|---|
| `withErrors` | Not started |
| `@laneta/core` services: email beyond signup, delivery events and unsubscribe (testimonial; the odds-movement, reward and campaign emails that will use `email-queue`), campaigns, segments, rewards, tremendous, reports, comments, affiliate, cacheService, sportsbook adapters, support, notifications/audit | Not started (sportsbook adapters begin in `sports` #10 as `@laneta/sports`) |
| `apps/worker` (Socket.io, cron, BullMQ) | Socket.io, the cron and queue runners and the `email` consumer are built; hot-game alerts and the odds watchlist are the only cron jobs, so the old server still runs the other schedulers and the moderation queue. Nothing enqueues emails yet (the queued emails move with their features). Not started: deploy config. No API route publishes events yet and no frontend connects. Two replicas sharing rooms through the adapter and the real Clerk/Postgres path are untested |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/markets`, `ui`, `config` | Not started; created when a functionality first needs them. `packages/types` has the socket contracts only |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| `DailyStats`, `TelegramDailyStats` models, laneta-server's `dailyStatsSnapshot` job and the admin trends | **Deliberately removed** by the user (2026-12-09) in `remove-daily-stats`: not part of the new system; tables dropped |
| Packages not in the target: `@laneta/redis` (in the code), `@laneta/sports` (branch #10) | An intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Sentry, Cloudflare, Railway services, CI, backups | Not started |
| QStash (listed among the target's external services) | **Deliberately not used**: Resend `scheduledAt` covers the only delayed email; BullMQ covers queued work |
