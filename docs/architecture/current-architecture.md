# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-07, branch `admin-core` (based on `main` at `7053fb6`).

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET /api/user/me`, `POST /api/user/onboarding`, `POST /api/webhooks/clerk`, admin core (`/api/admin/users*`, `stats`, `stats/trends`, `audit-log`, `search`); wrappers `withAuth`, `withRole`, `withApiKey`, `withRateLimit`; general rate limit on `/api/*` (`proxy.ts`) | sports, top events, rest of `/api/user`, rewards, watchlist, comments, unsubscribe, support, other admin routes (rewards, campaigns, segments, email templates, comments moderation, email/notifications/system), other webhooks; `withErrors` |
| `packages/db` | Prisma schema (34 models, 25 enums), 31 migrations, subscription seed, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `admin` | everything else |
| `packages/redis` | Redis client, cache, rate limiter (Redis and in-memory) | — |
| `apps/client`, `apps/admin`, `apps/worker`, `apps/telegram-bot` | — | all |
| `packages/types`, `markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL, Redis | — |
| Deployment / CI | none in repo | Railway services, Cloudflare, GitHub Actions, Sentry, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · onboarding · Clerk webhook · admin<br/>proxy.ts: rate limit /api/*]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · admin]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
      REDISPKG[@laneta/redis<br/>ioredis 5.11 · cache · rate limiter]
    end
  end

  FE[Frontends<br/>still the old apps] -- REST · Clerk Bearer --> API
  ADMINFE[Admin back office<br/>still the old app] -- REST · Clerk Bearer · admin roles --> API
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

| `GET /api/admin/users` | admin, superadmin, API key | Active users with laneta-server's filters (search, role, signupMethod, subscription, isBanned, onboardingCompleted, hasReferrer, created and last-signed-in ranges), sort, paging (limit 1–100), `?format=csv` of the page | `admin` |
| `GET /api/admin/users/:id` | admin+ | Profile, preferences, subscription, 20 latest email logs, up to 100 watchlist items, referral code, points (number), `referredByUser`, `referredUsers` (by `referredBy`); `segment: null`. 404 for deleted users | `admin` |
| `PATCH /api/admin/users/:id/role` | superadmin | `{ role }`; not your own (except to superadmin); **the last superadmin can't be demoted** (serialized with an advisory lock) | `admin` |
| `PATCH /api/admin/users/:id/ban` | admin+ | `{ isBanned }`; not yourself; admins can't be banned but can be unbanned. Applies on the user's next request (403 in `withAuth`) | `admin` |
| `PATCH /api/admin/users/:id/preferences` | admin+ | Boolean `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions`; creates a missing preferences row | `admin` |
| `DELETE /api/admin/users/:id` | superadmin | Not yourself or admins. Clerk `users.deleteUser` (404 = done, other errors → 502), then the same **soft delete** as `user.deleted` | `admin`, `users` |
| `GET /api/admin/stats` | admin+ | totals, new users 7/30 days, onboarding, alerts, by role, by subscription, 10 newest; `onlineUsers: 0` until sockets exist | `admin` |
| `GET /api/admin/stats/trends` | admin+ | `DailyStats` for 7–365 days (default 30); empty until the snapshot job moves to the worker | `admin` |
| `GET /api/admin/audit-log` | admin+ | Filters, paging, `?format=csv`; rows without an admin (API key) show an "Internal" stand-in | `admin` |
| `GET /api/admin/search` | admin+ | `?q=` (2+ characters): 5 newest active users by email or name | `admin` |

Admin routes keep laneta-server's response style: plain objects (`{ success: true }` only for ban and delete) and its error strings. Every admin change writes an `AuditLog` row (admin id or null for the API key, action, target, details, client IP from `x-forwarded-for`) in the same transaction (`lib/admin.ts` builds the actor).

Deferred to later features: welcome/testimonial emails, PostHog events (`user_logged_in`, `onboarding_completed`), referral processing, the `user:created` and `audit:action` admin socket events, the admin engagement `segment` (filter ignored, detail `null`), rate limits on admin role changes and deletes (with Redis).

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError` |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding`, phone normalisation, brand list |
| `@laneta/core/admin` | Admin users (`listUsers`, `usersCsv`, `getUserDetail`, `changeUserRole`, `setUserBan`, `overrideUserPreferences`, `checkUserDelete`, `softDeleteUser`, `searchUsers`), `getAdminStats`, `getStatsTrends`, `listAuditLog` / `auditLogCsv`; audit rows written in the change's transaction. Active users only |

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
- Scripts: `db:generate`, `db:migrate`, `db:deploy`, `db:seed` (subscription rows, `prisma/seed.ts`), `db:studio`.
- **34 models, 25 enums, 31 migrations.** The first 23 are the old server's migrations, unchanged; then:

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
| #32 | `rewards-points-core` | `@laneta/core/rewards` (single points writer, stations, referrals), 7 `/api/rewards` routes, `User.referralAppliedAt`, rewards seed |
| #34 | `worker` | `apps/worker`: Socket.io server, realtime publisher, socket event types |

## Gaps against the target

| Target piece | Status |
|---|---|
| `withErrors` | Not started |
| `@laneta/core` services: email, campaigns, segments, rewards, tremendous, reports, topEvents, comments, affiliate, cacheService, sportsbook adapters, support, notifications | Not started; audit is in the code (`@laneta/core/admin`, written by admin core) (sportsbook adapters begin in `sports` #10 as `@laneta/sports`) |
| `apps/worker` (Socket.io, cron, BullMQ) | Not started; the old server still runs all background work |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/types`, `markets`, `ui`, `config` | Not started; created when a functionality first needs them |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| Packages not in the target: `@laneta/redis` (in the code), `@laneta/sports` (branch #10) | An intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Sentry, Cloudflare, Railway services, CI, backups | Not started |
