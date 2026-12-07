# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-07, branch `sports-cache` (into `dev`; state of `dev` after `route-errors`, `route-rate-limits` and `signup-referral`).

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET`/`PATCH /api/user/me`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`, `POST /api/user/onboarding`, `GET/POST /api/watchlist`, `PATCH/DELETE /api/watchlist/:eventId/:selectionName`, `POST /api/webhooks/clerk`, `POST /api/webhooks/resend`, admin core (`/api/admin/users*`, `stats`, `stats/trends`, `audit-log`, `search`), 7 player routes under `/api/rewards`, 8 routes under `/api/sports` + `GET /api/top-events` (cached), JSON 404 for unknown `/api/*`; wrappers `withAuth`, `withRole`, `withApiKey`, `withErrors`, `withRateLimit`, `withUserRateLimit`; Sentry error reporting | rest of `/api/user` (delete), rewards social tasks (social-follow, upload-post, telegram-join), comments, unsubscribe, support, other admin routes (rewards, campaigns, segments, email templates, comments moderation, email/notifications/system), other webhooks |
| `packages/db` | Prisma schema (34 models, 25 enums), 32 migrations, subscription and rewards seeds, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `profile`, `rewards`, `admin`, `errors`, `realtime` (publish live events, presence reads), `watchlist`, `email` (signup emails), `email-queue` (BullMQ `email` queue: enqueue, job processing), `email-events` (Resend delivery events) | everything else |
| `packages/redis` | `@laneta/redis`: fail-fast client, cache, rate limiter | — |
| `packages/sports` | `@laneta/sports`: provider contract, vendor registry, sports-service client and provider, read-through cache | other vendors' providers |
| `apps/worker` | Socket.io server (Redis adapter, Clerk-verified), presence, `/health`, BullMQ `email` consumer | node-cron schedulers, other BullMQ consumers (comment moderation) |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | — | all |
| `packages/types` | Socket event contracts, room names | API request/response types |
| `packages/markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL, Redis (rate limits and health in `apps/api` through `@laneta/redis`; Socket.io adapter, pub/sub and presence through `apps/worker` and `@laneta/core/realtime`; sports cache in `apps/api`; BullMQ `email` queue through `@laneta/core/email-queue` and `apps/worker`) | — |
| Ops | Sentry (errors, `apps/api`) | Railway services, Cloudflare, GitHub Actions, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · tracking · alerts · subscription · onboarding · Clerk + Resend webhooks · rewards · watchlist · admin]
      WORKER[apps/worker<br/>Node · Socket.io · :4100<br/>Clerk-verified · presence · /health · email queue consumer]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · profile · rewards · errors · email · email-queue · email-events · watchlist · admin · realtime]
      TYPES[@laneta/types<br/>socket events · rooms]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
      SPORTS[@laneta/sports<br/>providers · vendor registry · cache]
    end
  end

  FE[Frontends<br/>still the old apps] -- REST · Clerk Bearer --> API
  ADMINFE[Admin back office<br/>still the old app] -- REST · Clerk Bearer · admin roles --> API
  CLERK[Clerk] -. signed webhook · Svix .-> API
  API -- verifyToken · users API --> CLERK
  RESEND[Resend] -. signed webhook · Svix .-> API

  API --> CORE
  API --> DB
  CORE --> DB
  DB -- SQL --> PG[(PostgreSQL)]
  CORE -- emails.send · idempotency key --> RESEND[Resend]

  API -- rate limits · health · sports cache --> REDIS[(Redis)]
  API --> SPORTS
  SPORTS -- REST · X-API-Key · ?vendor= --> SPORTSSVC[La Neta sports service]
  CORE -- publish live events --> REDIS
  CORE -- enqueue email jobs · BullMQ --> REDIS
  REDIS -- BullMQ email jobs --> WORKER
  WORKER -- emails.send · batch.send --> RESEND
  REDIS -- Socket.io adapter --> WORKER
  WORKER --> TYPES
  CORE --> TYPES
  WORKER --> DB
  WORKER -- verifyToken --> CLERK
  FE -. Socket.io · Clerk token .-> WORKER
  API -. errors · when SENTRY_DSN is set .-> SENTRY[Sentry]
```

## Tooling

| | |
|---|---|
| Package manager | pnpm 10.34.9, workspaces `apps/*`, `packages/*` |
| Build orchestration | Turborepo 2.11. Tasks: `db:generate` (cached on `schema.prisma`), `build`, `dev`, `lint`, `test`; all depend on `db:generate` first |
| Node | `>=20.9.0` |
| TypeScript | 6.0.3, shared `tsconfig.base.json` (ES2022, `moduleResolution: Bundler`, `strict`, `noUncheckedIndexedAccess`, `noEmit`) |
| Lint | `tsc --noEmit` per workspace (no ESLint yet) |
| Tests | Vitest 5 per workspace; DB tests run migrations against `TEST_DATABASE_URL` (its name must contain `test`). A Postman collection per functionality in `e2e/postman/` (generated by `generate-<functionality>.mjs`, run with Newman) |
| Packages | Consumed as TypeScript source (`exports` → `./src/*.ts`); no build step |
| Claude workflow | `.claude/` skills (`/migrate`, `/next`, `/verify`, `/pr-check`, `/build-log`, `/architecture`, …), hooks, `docs/build-log/`, `docs/architecture/` |

## apps/api

Next.js **16.4.6**, React 19, route handlers under `app/api/`. Dev and start on port **4000**. `reactStrictMode`, `poweredByHeader: false`, wrapped in `withSentryConfig`. Depends on `@laneta/core`, `@laneta/db`, `@laneta/redis`, `@laneta/sports`, `@clerk/backend` 3.34, `@sentry/nextjs` 11.23, `svix` 2.11 (Resend webhook signatures).

### Route wrappers (`lib/auth.ts`)

Per-route wrappers on the Node runtime (not edge middleware), replacing the old `requireAuthentication` + `attachUser` + `requireRole` + `allowInternalApiKey`.

| Wrapper | Behavior |
|---|---|
| `withAuth(handler, { allowApiKey?, allowMissingUser?, where? })` | Verifies `Authorization: Bearer` with `@clerk/backend` `verifyToken`: locally with `CLERK_JWT_KEY` when set, else through `CLERK_SECRET_KEY`; checks `azp` against `CLERK_AUTHORIZED_PARTIES`. Loads the user through `@laneta/core/users`. 401 for no/invalid token, missing user, or `status !== ACTIVE` (deleted); 403 if banned. Passes an `AuthContext`: `user`, `pending` (signed in, no DB row yet) or `internal` |
| `withRole(roles, handler, { allowApiKey?, where? })` | `withAuth` + role check (403) |
| `withApiKey(handler, { where? })` | Internal only: timing-safe `X-API-Key` vs `INTERNAL_API_KEY` |

All three include `withErrors`: an error thrown by the auth step (e.g. the database is down while loading the user) or by the handler answers the generic JSON 500 and is reported once, with the signed-in user's id (or the Clerk id of a `pending` user) and `where` (the option, else the request path). `withRole` reuses `withAuth`'s, so nothing is reported twice. 401/403 answers are unchanged, and errors a route catches itself keep the route's own status and message.

Errors use `{ success: false, error }` (`lib/http.ts`), matching the old server so the existing frontends keep working. `lib/clerk.ts` maps Clerk users and webhook payloads to `@laneta/core/users` inputs.

### Error handling and Sentry (`lib/errors.ts`, `lib/sentry.ts`, `instrumentation.ts`)

| Piece | Behavior |
|---|---|
| `withErrors(handler, where?)` | Catches anything the handler throws, reports it, answers `500 { success: false, error: "Internal server error" }`. The error's message never reaches the client. The handler gets a `scope` to add `userId` / `clerkId` to the report. Inside `withAuth`, `withRole` and `withApiKey`; used directly by `/api/health` |
| `reportError(error, { where, method?, userId?, … })` | Sets Sentry tags `where` / `method` and the user id on a scope, then logs once through `@laneta/core/errors` |
| Sentry init (`sentry.server.config.ts`, from `instrumentation.ts` `register`) | Only when `SENTRY_DSN` is set; Node runtime only. Errors only (no tracing). `dataCollection` off for user info, cookies, bodies and query strings; request headers minus `authorization`, `cookie`, `x-api-key`, `svix-signature`; `beforeSend` (`scrubEvent`) removes the same again and keeps only `user.id`. Environment: `SENTRY_ENVIRONMENT` → `RAILWAY_ENVIRONMENT_NAME` → `NODE_ENV`; release: `SENTRY_RELEASE` → `RAILWAY_GIT_COMMIT_SHA` |
| `captureConsoleIntegration` (level `error`) | Every `console.error` becomes a Sentry event (an `Error` argument keeps its stack), so the routes' own catch-and-log blocks are reported unchanged |
| `onRequestError = captureRequestError` | Reports errors a route throws without catching, in routes without a wrapper (the wrappers catch first) |
| Source maps | `withSentryConfig` uploads them at build time only when `SENTRY_AUTH_TOKEN` is set |

### Routes

| Route | Access | Does | Core |
|---|---|---|---|
| `GET /api/health` | Public | `SELECT 1` through Prisma. `200 { status: "ok", db: "ok" }` or `503 degraded`; `withErrors` | — |
| `GET /api/user/me` | Signed in | The user's profile (`{ success, user }`). If the `user.created` webhook hasn't arrived yet, creates the user from Clerk data or links an existing `ACTIVE` row with the same email (409 if that email belongs to another live Clerk account); re-checks the ban after linking. When it creates the user, it sends the signup emails and applies the sign-up referral code from Clerk's `unsafeMetadata` (same helper as the webhook) | `users`, `email`, `rewards` |
| `PATCH /api/user/me` | Signed in | Updates profile fields and email preferences in one transaction (`phoneNumber` checked against optional `phoneCountry`, default Mexico; a phone number can be replaced, not removed; an unknown `timeZone` is dropped, a malformed one is 400). A changed name is pushed to Clerk inside the transaction: Clerk fails → rollback and 502, nothing saved. Creates a missing `UserPreferences` row with `promotions` off. 10 per minute per user | `profile` |
| `PATCH /api/user/tracking` | Signed in | First-touch attribution: saves `clickId`, `network` and `area` (stored as `referredBy`), each only while still empty; 200 "Tracking already set" if both click id and network exist. The organic click fallback is deferred | `profile` |
| `POST /api/user/alerts/toggle` | Signed in | Turns alerts on or off; creates a missing `UserPreferences` row (promotions off) | `profile` |
| `GET /api/user/subscription` | Signed in | The user's subscription status | `profile` |
| `POST /api/user/onboarding` | Signed in | Saves the onboarding answers with a **required** E.164 phone number and marks onboarding complete, atomically. 404 no user, 400 already completed, 400 `Validation failed` with `details`. `amountToBet` optional, default 100 | `onboarding` |
| `GET /api/watchlist` | Signed in | `{ success, items, finished }`: watched selections whose event hasn't started (soonest first) and ones that started in the last 24h. Older items are deleted in the background. 404 no user | `watchlist` |
| `POST /api/watchlist` | Signed in | Watch a selection (`eventId, eventName, sportCode, selectionName, currentOdds, targetOdds?, startTime`). 201 `{ success, item }`. Max 10 per user, applied only to new selections and held under concurrency (user row locked); adding again updates odds, `eventName` and `startTime`. 400 with laneta-server's error strings | `watchlist` |
| `PATCH /api/watchlist/:eventId/:selectionName` | Signed in | Set or clear (`null`) `targetOdds`. `{ success, updated }`, 0 when not watched. The selection name is decoded once | `watchlist` |
| `DELETE /api/watchlist/:eventId/:selectionName` | Signed in | Stop watching. `{ success: true }`, also when not watched | `watchlist` |
| `/api/*` (any other path, GET/POST/PUT/PATCH/DELETE) | Public | `404 { success: false, error: "Route not found" }` instead of Next.js's HTML page; real routes always win (`app/api/[...slug]`) | — |
| `POST /api/webhooks/clerk` | Signed webhook (Svix, `CLERK_WEBHOOK_SECRET`) | `user.created` / `user.updated` / `user.deleted` keep `User` in sync; `user.updated` re-reads the current Clerk user (brief Clerk errors retried in the request), so late or retried events cannot overwrite newer data. A `user.created` that creates the row sends the signup emails (welcome + team notification) and applies the sign-up referral code from `unsafe_metadata.referralCode` (`applyReferral`, awaited; an invalid code or a rewards error is logged or reported, never fails the webhook; a retry or a linked existing row does not apply it). An email failure never fails the webhook. `user.deleted` is a **soft delete**: the row stays as `DELETED` with its details, onboarding is reset, the user's comments become `removed`, and everything else the user owns is deleted. Known unfixable cases answer 200; other errors 500 so Svix retries. Idempotent | `users` |
| `GET /api/rewards/tasks` | Signed in | Every reward task (inactive too) with `completedCount` and `isMaxed` | `rewards` |
| `GET /api/rewards/my-points` | Signed in | Total points and history, newest first; `page` ≥ 1, `limit` 1–50 (bad values → defaults 1 / 20) | `rewards` |
| `GET /api/rewards/progress` | Signed in | Active stations with the user's status (`locked`/`available`/`claimed`/`rejected`/`fulfilled`) and `nextStation` | `rewards` |
| `GET /api/rewards/referral` | Signed in | The user's referral code (created on first call), `signupCount`, `pointsEarned` | `rewards` |
| `POST /api/rewards/apply-referral` | Signed in | Records a referral once per new user (the sign-up code from Clerk metadata is already applied by the webhook or the `/me` fallback); 200 `processed` / `alreadyProcessed`, 400 `Referral code is required` / `Invalid or self-referral code` | `rewards` |
| `POST /api/rewards/feedback` | Signed in | Awards the feedback task once (text 10–2000, rating 1–5 optional); text and rating kept in the award's metadata | `rewards` |
| `POST /api/rewards/stations/:id/claim` | Signed in | `available → claimed` atomically; 400 `Station not unlocked yet` / `Station already <status>` / `Station not available`. 2 per hour per user | `rewards` |

| `GET /api/admin/users` | admin, superadmin, API key | Active users with laneta-server's filters (search, role, signupMethod, subscription, isBanned, onboardingCompleted, hasReferrer, created and last-signed-in ranges), sort, paging (limit 1–100), `?format=csv` of the page | `admin` |
| `GET /api/admin/users/:id` | admin+ | Profile, preferences, subscription, 20 latest email logs, up to 100 watchlist items, referral code, points (number), `referredByUser`, `referredUsers` (by `referredBy`); `segment: null`. 404 for deleted users | `admin` |
| `PATCH /api/admin/users/:id/role` | superadmin | `{ role }`; not your own (except to superadmin); **the last superadmin can't be demoted** (serialized with an advisory lock). 10 per minute per admin | `admin` |
| `PATCH /api/admin/users/:id/ban` | admin+ | `{ isBanned }`; not yourself; admins can't be banned but can be unbanned. Applies on the user's next request (403 in `withAuth`) | `admin` |
| `PATCH /api/admin/users/:id/preferences` | admin+ | Boolean `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions`; creates a missing preferences row | `admin` |
| `DELETE /api/admin/users/:id` | superadmin | Not yourself or admins. Clerk `users.deleteUser` (404 = done, other errors → 502), then the same **soft delete** as `user.deleted`. 10 per minute per admin | `admin`, `users` |
| `GET /api/admin/stats` | admin+ | totals, new users 7/30 days, onboarding, alerts, by role, by subscription, 10 newest; `onlineUsers: 0` until sockets exist | `admin` |
| `GET /api/admin/stats/trends` | admin+ | `DailyStats` for 7–365 days (default 30); empty until the snapshot job moves to the worker | `admin` |
| `GET /api/admin/audit-log` | admin+ | Filters, paging, `?format=csv`; rows without an admin (API key) show an "Internal" stand-in | `admin` |
| `GET /api/admin/search` | admin+ | `?q=` (2+ characters): 5 newest active users by email or name | `admin` |

Admin routes keep laneta-server's response style: plain objects (`{ success: true }` only for ban and delete) and its error strings. Every admin change writes an `AuditLog` row (admin id or null for the API key, action, target, details, client IP from `x-forwarded-for`) in the same transaction (`lib/admin.ts` builds the actor).

Points are `Decimal(12,2)` in the database and JSON numbers in every response (`toPoints`).

Rate limits: `proxy.ts` limits every `/api/*` request to 100 per minute per IP through `@laneta/redis` (webhooks, `/api/health` and calls with a valid `X-API-Key` are exempt; in-memory without `REDIS_URL`); `withRateLimit` adds per-route limits by IP. `withUserRateLimit` (inside `withAuth` / `withRole`, after the auth checks, before the handler) counts per signed-in Clerk user, by IP for API key calls: `strict` (2 per hour) on the station claim, `sensitive` (10 per minute) on `PATCH /api/user/me` and admin role changes and deletes. All limits answer the same 429 (`Retry-After`, `X-RateLimit-*`) and turn off with `RATE_LIMIT_ENABLED=false`. `/api/health` also reports Redis.

Deferred to later features: the testimonial email (24h after signup; will use Resend `scheduledAt`, QStash is not used), PostHog events (`user_logged_in`, `onboarding_completed`, `reward_points_earned`), the `user:created` admin socket event and `rewards:points_earned` user socket event, watchlist PostHog events (`watchlist_item_added`, `watchlist_item_removed`, `watchlist_target_odds_updated`), the odds watchlist scheduler and its emails (moves to `apps/worker`), the `audit:action` admin socket event, the admin engagement `segment` (filter ignored, detail `null`).

### Sports and top events (`lib/sports.ts`)

Public routes (general rate limit only), all through `@laneta/sports`. `?vendor=` picks a vendor from `SPORTS_VENDORS` (400 for an unknown one; `SPORTS_DEFAULT_VENDOR` or the first when absent). Path values are checked before any upstream call (400). Errors are `{ success: false, error }` with our own message (upstream details only in logs); 503 with `Retry-After` when the sports service is busy or down, 503 "not configured" without `SPORTS_*`.

| Route | Does |
|---|---|
| `GET /api/top-events?vendor=&days=&timezone=&odds=&ai=` | Upcoming events of the vendor's priority leagues plus hot games (neutral format). `days` clamped 1–7, `odds`/`ai` on unless `"false"`, unknown `timezone` 400 |
| `GET /api/sports/event/:eventId/markets?vendor=&search=` | One event with all its markets (neutral format); 404 `Event not found` |
| `GET /api/sports/list` | Available sports (vendor's raw feed) |
| `GET /api/sports/:sportCode` | A sport's events; 404 `Sport not found`; a real sport with no events → 200 with an empty sport |
| `GET /api/sports/:sportCode/:leagueId` | A league's events; 404 `League not found` / `Sport not found` |
| `GET /api/sports/market-types/:sportCode` (old alias `/odds-types/:sportCode`) | Market types of a sport |
| `GET /api/sports/match-markets/:sportCode?marketType=` (old name `mktSort`) | One market type across a sport's matches; 404 `Market type not found` |
| `GET /api/sports/event/:eventId/odds?marketType=` | One event's markets of one type; 404 `Event not found` |

Raw-feed routes answer 501 for a vendor whose provider has no feed.

**Cache:** every provider is wrapped in `withSportsCache`. Successful answers are kept 180 s (feed reads, odds, markets) or 900 s (top events), keyed `sports:<vendor>:<operation>:<hash>` / `top-events:<vendor>:<hash>` over every parameter. Errors (404s included) and a sport's events answer without events are not stored. Stored in Redis (`RedisCache`, shared) with `REDIS_URL`; otherwise `MemoryCache`, per instance. A Redis outage only means calls go to the sports service. Identical calls in flight share one upstream call. No invalidation route: `POST /api/top-events/populate` stays on the sports service and doesn't clear this cache.

## apps/worker

Plain Node + TypeScript (run with `tsx`; `build` is a type check). Port **4100** (`PORT`). Always-on, one replica for now. Depends on `@laneta/core`, `@laneta/db`, `@laneta/types`, `@clerk/backend`, `socket.io` 4.8, `@socket.io/redis-adapter`, `ioredis`, `bullmq` 5.81. Replaces `services/socketService.js` and `services/email/emailWorker.js` of the old server. Cron schedulers and the comment-moderation consumer are not here yet.

- **`src/server.ts`** `createWorkerServer(deps)`: HTTP server with `GET /health` and Socket.io at `/socket.io` (`polling` + `websocket`) on the Redis adapter. Dependencies (Redis, token verifier, role lookup) are injected, so tests run it without Clerk or Postgres.
- **Auth:** the handshake needs `auth.token`; the Clerk user id comes from the verified token (`src/auth.ts`, same key rules as `apps/api`), never from a client-sent `clerkId`. Without a valid token the connection is refused.
- **Rooms and events:** every socket joins `user:<clerkId>`. Client events: `ping` (→ `pong`), `subscribe:alerts` / `unsubscribe:alerts` (`alerts:sports`), `join:comments` / `leave:comments` (`comments:<eventId>`), `join:admin` (only `admin` and `superadmin` roles, answered with `admin:joined`). Sends `connected` on connect.
- **On connect:** `User.lastSignedInAt` is updated with `updateMany` (the row may not exist yet while signup syncs from Clerk).
- **Presence:** Redis sorted set `presence:sockets` (member `<clerkId>|<socketId>`, score = expiry, TTL 60 s). The worker refreshes its live sockets every 20 s and removes them on disconnect and on shutdown, so a crashed worker's users go offline within a minute.
- **Email queue (`src/email-worker.ts`):** BullMQ `Worker` on the `email` queue, concurrency 2, at most 4 jobs/s, started next to Socket.io. Each job runs `processEmailJob` from `@laneta/core/email-queue` (Resend; needs `RESEND_API_KEY`). A Resend 429 pauses the whole queue for 60 s and retries the job without counting an attempt. Own Redis connection with `maxRetriesPerRequest: null` (BullMQ's requirement), so it waits out a Redis outage.
- **Shutdown:** SIGTERM/SIGINT lets in-flight email jobs finish, removes presence, closes Socket.io and the Redis connections.

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`, `resend` 6.42, `bullmq` 5.81 (email queue). Never imports Sentry. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError`; field rules shared by onboarding and profile (`users/fields.ts`: phone normalisation and check, amount, minutes, time zone, email preferences, brand list) |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding` |
| `@laneta/core/profile` | `validateProfileUpdate`, `validateTracking` (zod), `updateProfile` (with a `beforeCommit` hook inside the transaction), `clerkNameUpdate`, `saveTracking`, `toggleAlerts` |
| `@laneta/core/email` | `sendSignupEmails` (never throws), `sendWelcomeEmail` (writes `EmailLog` queued → sent / failed), `sendNewUserAdminNotification`, `EmailSender` (Resend by default, replaceable in tests), `EmailSendError`, `EmailConfigError`. Internal: laneta-server's templates and layout, `EmailTemplate` subject overrides, HMAC unsubscribe tokens (same as laneta-server). Idempotency keys `welcome:<userId>`, `admin_new_user:<userId>` |
| `@laneta/core/email-queue` | BullMQ `email` queue (laneta-server `emailQueue.js` + `emailWorker.js`). Producer: `enqueueEmail(job, opts?)`, `enqueueEmailBulk(jobs)`, `closeEmailQueue()`; defaults 3 attempts, exponential backoff from 5 s, completed jobs kept 7 days, failed 30. Typed jobs: single `{ emailLogId, to, subject, html, headers?, tags?, campaignId? }` or `{ batch: [...] }` (the caller creates the `queued` EmailLog first). Without `REDIS_URL` it sends right away through the same processing (one-time warning, failures returned, not thrown); with Redis configured but unreachable it throws (`EmailQueueUnavailableError` after 3 s) and nothing is queued. Fail-fast producer connection. `processEmailJob`: key `email:<emailLogId>`, or one batch call keyed by the sorted EmailLog ids (SHA-256 above 256 characters) with fallback to one send per email; EmailLog `sent` (Resend id) or `failed` (error text); 429 → `EmailRateLimitedError`, other 4xx → no retry, rest retried. Campaign hook `onCampaignResult` (not wired: campaigns aren't ported). No caller yet |
| `@laneta/core/email-events` | `applyResendEmailEvent` (zod-checked payload → `applied` / `skipped` / `ignored`; conditional writes, safe to repeat) |
| `@laneta/core/rewards` | `awardPoints`: **the only writer of earned points**. Per-user `pg_advisory_xact_lock`, then in one transaction: user `ACTIVE`, task active, dedup key, `maxPerUser`, `cooldownHours`, `PointTransaction`, `UserPoints.totalPoints` increment, unlock of every active station reached; returns `null` when skipped. Also `getTasksForUser`, `getUserTransactions`, `getUserTotalPoints`, `getUserProgress`, `claimStation` (atomic), `getReferralStats`, `applyReferral` (once per user via `User.referralAppliedAt`), validation, and `format*` / `toPoints` (Decimal → number) |
| `@laneta/core/watchlist` | `validateAddToWatchlist`, `validateTargetOdds` (zod), `getWatchlist`, `deleteWatchlistItems`, `addToWatchlist` (locked transaction, `MAX_WATCHLIST_ITEMS` 10), `updateTargetOdds`, `removeFromWatchlist` |
| `@laneta/core/admin` | Admin users (`listUsers`, `usersCsv`, `getUserDetail`, `changeUserRole`, `setUserBan`, `overrideUserPreferences`, `checkUserDelete`, `softDeleteUser`, `searchUsers`), `getAdminStats`, `getStatsTrends`, `listAuditLog` / `auditLogCsv`; audit rows written in the change's transaction. Active users only |
| `@laneta/core/realtime` | Publishing side of live events: `emitToUser`, `emitToRoom`, `emitToAdmins`, `emitToAll` (typed by `@laneta/types`, delivered by the worker through Redis; they never throw and do nothing without `REDIS_URL`), and presence reads `isUserOnline`, `getOnlineUserIds`, `getOnlineUsersCount`, `getUserSocketCount`. Uses `@socket.io/redis-emitter`; its publish is wrapped because the emitter drops the promise, so a Redis outage would otherwise be an unhandled rejection. |
| `@laneta/core/errors` | `reportError(error, { where, … })` (never throws), `setErrorReporter` (for apps without Sentry's console integration). Default: `console.error("[where]", error)` |

### @laneta/types

Shared by the API, the worker and the browsers: `ServerEventPayloads` / `ServerToClientEvents` (the 24 events the server sends), `ClientToServerEvents`, and `rooms` (the one place room names are spelled). Only `rooms` exists at runtime.

### @laneta/sports

Vendor-agnostic sports data; no runtime dependencies (no Redis: the cache is injected).

| Export | Contents |
|---|---|
| `SportsProvider`, `SportsFeed` | The contract: `topEvents`, `eventMarkets` (neutral format) and the optional raw `feed` |
| `createSportsRegistry`, `parseVendors` | Vendor ids from config → one provider per vendor, built on first use; 400 unknown vendor, 501 no feed |
| `createSportsServiceClient`, `createSportsServiceProvider` | The La Neta sports service (`X-API-Key`, `?vendor=`), its errors mapped to our status codes, not-found checks against the vendor's own lists |
| `withSportsCache`, `SportsCache`, `sportsCacheKey`, `SPORTS_CACHE_TTL`, `sportsServiceCacheable` | Read-through cache around any provider (see `apps/api` above); `SportsCache` is the `getJson`/`setJson` part of `@laneta/redis`'s `Cache` |
| `SportsError`, `SportsConfigError` | Errors with the status and message our API answers with |

### @laneta/db

- Prisma **7.10.1**, generator `prisma-client` → `src/generated/prisma`, preview feature `partialIndexes`, provider `postgresql`.
- `src/client.ts`: `PrismaPg` adapter; one client reused across Next.js hot reloads; the exported `prisma` is a lazy proxy, so importing during a build without `DATABASE_URL` doesn't throw. `createPrismaClient()` for explicit clients.
- Exports: `.`, `./testing` (test-DB helpers for other workspaces), `./testing/global-setup`.
- Scripts: `db:generate`, `db:migrate`, `db:deploy`, `db:seed` (`prisma/seed.ts`: subscription rows; 9 reward tasks and 5 reward stations, create-only so admin edits survive), `db:studio`. The test setup runs the same seeds.
- **34 models, 25 enums, 32 migrations.** The first 23 are the old server's migrations, unchanged; then:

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
| `20261207120000_add_user_referral_applied_at` | `User.referralAppliedAt`: set once when a referral is applied |

Every query by email must filter on `status`.

| Domain | Models |
|---|---|
| Users | `User`, `UserPreferences`, `Subscription` |
| Email & campaigns | `EmailLog`, `EmailTemplate`, `Campaign`, `CampaignStep`, `CampaignRecipient`, `Segment` |
| Admin | `AuditLog`, `DailyStats` |
| Comments | `Comment`, `CommentLike`, `CommentReport`, `BannedWord`, `CommentBan` |
| Watchlist / odds | `WatchlistItem`, `OddsSnapshot` |
| Rewards | `RewardTask`, `PointTransaction`, `UserPoints`, `RewardStation`, `UserStation`, `TremendousOrder`, `TremendousWebhookEvent`, `ReferralCode`, `SocialFollowClaim`, `UserPostSubmission` |
| Telegram | `TelegramUser`, `TelegramWatchlistItem`, `BotClick`, `TelegramChannel`, `ChannelPost`, `TelegramDailyStats` |

## Data stores

| Store | Status | Used by |
|---|---|---|
| PostgreSQL | In use (local `laneta_dev` / `laneta_test`) | `@laneta/db` |
| Redis | In use: rate limits and the health check (`apps/api`, `@laneta/redis`); Socket.io adapter, pub/sub and presence (`apps/worker`, `@laneta/core/realtime`); sports cache (`apps/api`, keys `sports:*` and `top-events:*`); BullMQ `email` queue (keys `bull:email:*`; producer in `@laneta/core/email-queue`, consumer in `apps/worker`) | `apps/api`, `apps/worker`, `@laneta/core`, `@laneta/redis` |

## External services

| Service | Status | Used for |
|---|---|---|
| Clerk | In use | Token verification, users API, `user.*` webhooks |
| Resend | In use (`@laneta/core/email`, `@laneta/core/email-events`) | Welcome email and new-signup notification; delivery events arrive at `/api/webhooks/resend` and update `EmailLog` |
| QStash | **Not used** | laneta-server used it only to delay the testimonial email; Resend `scheduledAt` replaces it |
| Sentry | In use when `SENTRY_DSN` is set | `apps/api` errors (replaces the old SMTP error emails) |
| La Neta sports service | In use (`@laneta/sports`) | Events, markets, odds and top events for every configured vendor |
| Tremendous, Genius, Chatbase, OpenAI, Perplexity, PostHog, Telegram | Not yet | — |

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | api, db | PostgreSQL |
| `TEST_DATABASE_URL` | db (tests) | Test database; name must contain `test` |
| `CLERK_SECRET_KEY` | api, worker | Clerk API; token verification when no JWT key |
| `CLERK_JWT_KEY` | api, worker | Optional: verify session tokens locally |
| `CLERK_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/clerk` |
| `CLERK_AUTHORIZED_PARTIES` | api, worker | Allowed `azp` origins, comma-separated |
| `INTERNAL_API_KEY` | api | `X-API-Key` for internal callers |
| `RESEND_API_KEY` | api, worker | Resend; without it signup emails fail and are logged, and queued email jobs fail and are retried |
| `UNSUBSCRIBE_SECRET` | api | Signs unsubscribe links; required for user emails (no fallback) |
| `ADMIN_NOTIFY_EMAILS` | api | New-signup notification recipients, comma-separated; empty: not sent |
| `EMAIL_FROM`, `EMAIL_REPLY_TO` | api, worker | Optional sender overrides (the worker adds them to queued emails) |
| `CLIENT_URL`, `APP_BASE_URL`, `ADMIN_BASE_URL` | api | Optional link bases in emails (`/unsubscribe`, app, admin) |
| `EMAIL_LOGO_URL`, `FOUNDER_PHOTO_URL` | api | Optional images in emails |
| `RESEND_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/resend` |
| `SPORTS_API_URL`, `SPORTS_API_KEY` | api | La Neta sports service; without them sports routes answer 503 |
| `SPORTS_VENDORS`, `SPORTS_DEFAULT_VENDOR` | api | Vendor ids offered (comma-separated) and the default for requests without `?vendor=` (default: the first) |
| `REDIS_URL` | worker (required), api (rate limits, health, sports cache; works without it, each instance counting and caching on its own), core (realtime publish; without it emits do nothing. Email queue; without it queued emails are sent right away) | Redis |
| `RATE_LIMIT_ENABLED` | api | Set to `false` to turn rate limits off; on by default |
| `PORT` | worker | Port, default 4100 |
| `CORS_ORIGINS` | worker | Allowed browser origins, comma-separated; empty allows any (development) |
| `TEST_REDIS_URL` | worker, redis (tests) | Redis for the end-to-end socket and email queue tests (skipped without it; with it the worker tests also migrate the test database); `@laneta/redis` tests use database 15 and refuse any other |
| `SENTRY_DSN` | api | Turns Sentry on; empty = nothing sent |
| `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` | api | Optional; default to Railway's environment name and commit SHA |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | api (build) | Source map upload; skipped without the token |

## Deployment and CI

Nothing in the repo yet: no Dockerfiles, Railway config or GitHub Actions. Sentry is configured in code (see `apps/api`), but needs a project and `SENTRY_DSN` on Railway. Production still runs the old system ([legacy-architecture.md](legacy-architecture.md)).

## In flight (open PRs)

Built on their branches, not in `main` yet. Each branch's own copy of this file describes its additions.

| PR | Branch | Adds |
|---|---|---|
| #7 | `user-profile` | `PATCH /api/user/me`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`; `@laneta/core/profile` |
| #8 | `redis` | `@laneta/redis` (client, cache, rate limiter), rate limits on `/api/*`, `withRateLimit`, Redis in `/api/health` |
| #10 | `sports` | `@laneta/sports` (provider contract, vendor registry, sports-service client), `/api/sports/*`, `GET /api/top-events` |
| #24 | `clerk-webhook-order` | `user.updated` re-reads the current Clerk user, so out-of-order deliveries can't overwrite newer data |
| #26 | `email` | `@laneta/core/email` (Resend): welcome and new-signup emails from the Clerk webhook and `/me` |
| #27 | `resend-webhook` | `POST /api/webhooks/resend`, `@laneta/core/email-events`: delivery events update `EmailLog` |
| #28 | `watchlist` | `GET/POST /api/watchlist`, `PATCH/DELETE /api/watchlist/:eventId/:selectionName`; `@laneta/core/watchlist` |
| #32 | `rewards-points-core` | `@laneta/core/rewards` (single points writer, stations, referrals), 7 `/api/rewards` routes, `User.referralAppliedAt`, rewards seed |

## Gaps against the target

| Target piece | Status |
|---|---|
| `@laneta/core` services: email beyond signup and delivery events (testimonial, unsubscribe, queued alerts), campaigns, segments, rewards (points, stations and referrals are in the code; social tasks, admin rewards and payouts are not), tremendous, reports, topEvents, comments, affiliate, cacheService, sportsbook adapters, support, notifications (audit is in the code: `@laneta/core/admin`, written by admin core) | Not started (sportsbook adapters begin in `sports` #10 as `@laneta/sports`) |
| `apps/worker` (Socket.io, cron, BullMQ) | Socket.io done (`worker` branch); BullMQ `email` consumer done (`email-queue` branch, no producer calls it yet). Not started: node-cron schedulers, the comment-moderation consumer, deploy config. No API route publishes events yet and no frontend connects; the old server still runs all background work. Two replicas sharing rooms through the adapter and the real Clerk/Postgres path are untested |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/markets`, `ui`, `config` | Not started; created when a functionality first needs them. `packages/types` has the socket contracts only |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| Packages not in the target: `@laneta/redis`, `@laneta/sports` | Both in the code: an intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters). The sports part of cacheService is `withSportsCache` |
| Cloudflare, Railway services (incl. Redis), CI, backups | Not started |
| Sentry | Wired in `apps/api`; the Sentry project, `SENTRY_DSN` and alert rules are ops steps. Not in the worker or frontends yet |
| QStash (listed among the target's external services) | **Deliberately not used**: Resend `scheduledAt` covers the only delayed email; BullMQ covers queued work |
