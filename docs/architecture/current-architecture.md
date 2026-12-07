# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-07, branch `rewards-points-core` (based on `main` at `7053fb6`).

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET /api/user/me`, `POST /api/user/onboarding`, `POST /api/webhooks/clerk`, 7 player routes under `/api/rewards`; wrappers `withAuth`, `withRole`, `withApiKey`, `withRateLimit`; general rate limit on `/api/*` (`proxy.ts`) | sports, top events, rest of `/api/user`, rewards social tasks (social-follow, upload-post, telegram-join), watchlist, comments, unsubscribe, support, all admin routes, other webhooks; `withErrors` |
| `packages/db` | Prisma schema (34 models, 25 enums), 32 migrations, subscription and rewards seeds, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `rewards` | everything else |
| `packages/redis` | Redis client, cache, rate limiter (Redis and in-memory) | — |
| `apps/client`, `apps/admin`, `apps/worker`, `apps/telegram-bot` | — | all |
| `packages/types`, `markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL, Redis | — |
| Deployment / CI | none in repo | Railway services, Cloudflare, GitHub Actions, Sentry, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · onboarding · Clerk webhook · rewards<br/>proxy.ts: rate limit /api/*]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · rewards]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
      REDISPKG[@laneta/redis<br/>ioredis 5.11 · cache · rate limiter]
    end
  end

  FE[Frontends<br/>still the old apps] -- REST · Clerk Bearer --> API
  CLERK[Clerk] -. signed webhook · Svix .-> API
  API -- verifyToken · users API --> CLERK

  API --> CORE
  API --> DB
  CORE --> DB
  DB -- SQL --> PG[(PostgreSQL)]
  API --> REDISPKG
  REDISPKG -- RESP --> REDIS[(Redis)]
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

Next.js **16.4.6**, React 19, route handlers under `app/api/`. Dev and start on port **4000**. `reactStrictMode`, `poweredByHeader: false`. Depends on `@laneta/core`, `@laneta/db`, `@laneta/redis`, `@clerk/backend` 3.34.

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
| `sensitive` | 10/min | Per route with `withRateLimit` |
| `strict` | 2/hour | Per route with `withRateLimit` |

- `withRateLimit(handler, policy, { key? })` wraps any handler; `key` lets a route count by user (`user:<id>`) instead of IP. Over the limit: `429 { success: false, error, retryAfter }` with `Retry-After`; `X-RateLimit-Limit` / `-Remaining` on every counted response.
- Counted in Redis (shared by all instances) when `REDIS_URL` is set; in process otherwise, and also while Redis is down, so limits never switch off. `RATE_LIMIT_ENABLED=false` turns them off.
- **Client IP:** in production only `X-Real-IP` (set by Railway's edge); `X-Forwarded-For` is ignored there because clients can write it. Outside production the last `X-Forwarded-For` entry is a fallback. Only values `net.isIP` accepts count; IPv4-mapped IPv6 counts as IPv4, other IPv6 by /64. Requests without a valid IP share one `ip:unknown` limit in production and aren't counted elsewhere.
- `lib/api-key.ts`: the timing-safe `X-API-Key` check, shared by `withApiKey` and the proxy.

Errors use `{ success: false, error }` (`lib/http.ts`), matching the old server so the existing frontends keep working. `lib/clerk.ts` maps Clerk users and webhook payloads to `@laneta/core/users` inputs.

### Routes

| Route | Access | Does | Core |
|---|---|---|---|
| `GET /api/health` | Public | `SELECT 1` through Prisma and a Redis `PING`. `200 { status: "ok", db: "ok", redis }` (`redis`: `ok` / `down` / `disabled`, never fails the check) or `503 degraded` when the DB is down | — |
| `GET /api/user/me` | Signed in | The user's profile (`{ success, user }`). If the `user.created` webhook hasn't arrived yet, creates the user from Clerk data or links an existing `ACTIVE` row with the same email (409 if that email belongs to another live Clerk account); re-checks the ban after linking | `users` |
| `POST /api/user/onboarding` | Signed in | Saves the onboarding answers with a **required** E.164 phone number and marks onboarding complete, atomically. 404 no user, 400 already completed, 400 `Validation failed` with `details`. `amountToBet` optional, default 100 | `onboarding` |
| `POST /api/webhooks/clerk` | Signed webhook (Svix, `CLERK_WEBHOOK_SECRET`) | `user.created` / `user.updated` / `user.deleted` keep `User` in sync. `user.deleted` is a **soft delete**: the row stays as `DELETED` with its details, onboarding is reset, the user's comments become `removed`, and everything else the user owns is deleted. Known unfixable cases answer 200; other errors 500 so Svix retries. Idempotent | `users` |

| `GET /api/rewards/tasks` | Signed in | Every reward task (inactive too) with `completedCount` and `isMaxed` | `rewards` |
| `GET /api/rewards/my-points` | Signed in | Total points and history, newest first; `page` ≥ 1, `limit` 1–50 (bad values → defaults 1 / 20) | `rewards` |
| `GET /api/rewards/progress` | Signed in | Active stations with the user's status (`locked`/`available`/`claimed`/`rejected`/`fulfilled`) and `nextStation` | `rewards` |
| `GET /api/rewards/referral` | Signed in | The user's referral code (created on first call), `signupCount`, `pointsEarned` | `rewards` |
| `POST /api/rewards/apply-referral` | Signed in | Records a referral once per new user; 200 `processed` / `alreadyProcessed`, 400 `Referral code is required` / `Invalid or self-referral code` | `rewards` |
| `POST /api/rewards/feedback` | Signed in | Awards the feedback task once (text 10–2000, rating 1–5 optional); text and rating kept in the award's metadata | `rewards` |
| `POST /api/rewards/stations/:id/claim` | Signed in | `available → claimed` atomically; 400 `Station not unlocked yet` / `Station already <status>` / `Station not available` | `rewards` |

Points are `Decimal(12,2)` in the database and JSON numbers in every response (`toPoints`).

Deferred to later features: welcome/testimonial emails, PostHog events (`user_logged_in`, `onboarding_completed`, `reward_points_earned`), applying the Clerk-metadata referral code in the webhook, the `user:created` admin socket event and `rewards:points_earned` user socket event, the claim rate limit (2/hour, with Redis).

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError` |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding`, phone normalisation, brand list |
| `@laneta/core/rewards` | `awardPoints`: **the only writer of earned points**. Per-user `pg_advisory_xact_lock`, then in one transaction: user `ACTIVE`, task active, dedup key, `maxPerUser`, `cooldownHours`, `PointTransaction`, `UserPoints.totalPoints` increment, unlock of every active station reached; returns `null` when skipped. Also `getTasksForUser`, `getUserTransactions`, `getUserTotalPoints`, `getUserProgress`, `claimStation` (atomic), `getReferralStats`, `applyReferral` (once per user via `User.referralAppliedAt`), validation, and `format*` / `toPoints` (Decimal → number) |

### @laneta/redis

`ioredis` **5.11.1**; no dependency on Next.js, Prisma or core. Exports from `.`:

| Export | Contents |
|---|---|
| Client | `createRedisClient`, `getSharedRedisClient` (null without `REDIS_URL`), `closeSharedRedisClient`, `isRedisReady`, `waitForRedis` (≤1 s, only while the first connection opens), `pingRedis`. Reconnects forever in the background |
| `Cache` | `RedisCache`, `MemoryCache`; on Redis errors the value loads from the source |
| `RateLimiter` | `RedisRateLimiter` (atomic, falls back to in-process counts while Redis is down), `MemoryRateLimiter` (sweeps expired windows) |

Tests run against a real local Redis in DB 15 and refuse any other DB.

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
| Redis | In use when `REDIS_URL` is set; optional (the API works without it) | `@laneta/redis`: rate limits, cache |

## External services

| Service | Status | Used for |
|---|---|---|
| Clerk | In use | Token verification, users API, `user.*` webhooks |
| Sportsbooks / sports service, Resend, QStash, Tremendous, Genius, Chatbase, OpenAI, Perplexity, PostHog, Telegram, Sentry | Not yet | — |

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | api, db | PostgreSQL |
| `TEST_DATABASE_URL` | db (tests) | Test database; name must contain `test` |
| `CLERK_SECRET_KEY` | api | Clerk API; token verification when no JWT key |
| `CLERK_JWT_KEY` | api | Optional: verify session tokens locally |
| `CLERK_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/clerk` |
| `CLERK_AUTHORIZED_PARTIES` | api | Allowed `azp` origins, comma-separated |
| `INTERNAL_API_KEY` | api | `X-API-Key` for internal callers; also skips the general rate limit |
| `REDIS_URL` | api, redis | Redis for rate limits and the cache; optional |
| `RATE_LIMIT_ENABLED` | api | `false` turns rate limits off |
| `TEST_REDIS_URL` | redis (tests) | Test Redis; must use DB 15 |

## Deployment and CI

Nothing in the repo yet: no Dockerfiles, Railway config or GitHub Actions. Production still runs the old system ([legacy-architecture.md](legacy-architecture.md)).

## In flight (open PRs)

Built on their branches, not in `main` yet. Each branch's own copy of this file describes its additions.

| PR | Branch | Adds |
|---|---|---|
| #7 | `user-profile` | `PATCH /api/user/me`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`; `@laneta/core/profile` |
| #10 | `sports` | `@laneta/sports` (provider contract, vendor registry, sports-service client), `/api/sports/*`, `GET /api/top-events` |
| #24 | `clerk-webhook-order` | `user.updated` re-reads the current Clerk user, so out-of-order deliveries can't overwrite newer data |
| #26 | `email` | `@laneta/core/email` (Resend): welcome and new-signup emails from the Clerk webhook and `/me` |
| #27 | `resend-webhook` | `POST /api/webhooks/resend`, `@laneta/core/email-events`: delivery events update `EmailLog` |
| #28 | `watchlist` | `GET/POST /api/watchlist`, `PATCH/DELETE /api/watchlist/:eventId/:selectionName`; `@laneta/core/watchlist` |
| #30 | `errors` | Sentry error reporting, `withErrors`, `@laneta/core/errors`, JSON 404 for unknown `/api/*` |
| #33 | `admin-core` | Admin users, role, ban, preferences, soft delete, stats, trends, audit log, search |
| #34 | `worker` | `apps/worker`: Socket.io server, realtime publisher, socket event types |

## Gaps against the target

| Target piece | Status |
|---|---|
| `withErrors` | Not started |
| `@laneta/core` services: email, campaigns, segments, rewards (points, stations and referrals are in the code; social tasks, admin rewards and payouts are not), tremendous, reports, topEvents, comments, affiliate, cacheService, sportsbook adapters, support, notifications/audit | Not started (sportsbook adapters begin in `sports` #10 as `@laneta/sports`) |
| `apps/worker` (Socket.io, cron, BullMQ) | Not started; the old server still runs all background work |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/types`, `markets`, `ui`, `config` | Not started; created when a functionality first needs them |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| Packages not in the target: `@laneta/redis` (in the code), `@laneta/sports` (branch #10) | An intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Sentry, Cloudflare, Railway services, CI, backups | Not started |
