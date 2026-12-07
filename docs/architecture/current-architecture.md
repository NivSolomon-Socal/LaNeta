# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-07, branch `worker` (based on `main` at `7053fb6`).

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET /api/user/me`, `POST /api/user/onboarding`, `POST /api/webhooks/clerk`; wrappers `withAuth`, `withRole`, `withApiKey`, `withRateLimit`; general rate limit on `/api/*` (`proxy.ts`) | sports, top events, rest of `/api/user`, rewards, watchlist, comments, unsubscribe, support, all admin routes, other webhooks; `withErrors` |
| `packages/db` | Prisma schema (34 models, 25 enums), 31 migrations, subscription seed, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `realtime` (publish live events, presence reads) | everything else |
| `packages/redis` | Redis client, cache, rate limiter (Redis and in-memory) | — |
| `apps/worker` | Socket.io server (Redis adapter, Clerk-verified), presence, `/health` | node-cron schedulers, BullMQ consumers |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | — | all |
| `packages/types` | Socket event contracts, room names | API request/response types |
| `packages/markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL, Redis (API cache and rate limits; worker socket adapter and presence) | Redis for BullMQ |
| Deployment / CI | none in repo | Railway services, Cloudflare, GitHub Actions, Sentry, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · onboarding · Clerk webhook<br/>proxy.ts: rate limit /api/*]
      WORKER[apps/worker<br/>Node · Socket.io · :4100<br/>Clerk-verified · presence · /health]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · realtime]
      TYPES[@laneta/types<br/>socket events · rooms]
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

  CORE -- publish live events --> REDIS[(Redis)]
  REDIS -- Socket.io adapter --> WORKER
  WORKER --> TYPES
  CORE --> TYPES
  WORKER --> DB
  WORKER -- verifyToken --> CLERK
  FE -. Socket.io · Clerk token .-> WORKER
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

Deferred to later features: welcome/testimonial emails, PostHog events (`user_logged_in`, `onboarding_completed`), referral processing, the `user:created` admin socket event.

## apps/worker

Plain Node + TypeScript (run with `tsx`; `build` is a type check). Port **4100** (`PORT`). Always-on, one replica for now. Depends on `@laneta/core`, `@laneta/db`, `@laneta/types`, `@clerk/backend`, `socket.io` 4.8, `@socket.io/redis-adapter`, `ioredis`. Replaces `services/socketService.js` of the old server. Cron schedulers and BullMQ consumers are not here yet.

- **`src/server.ts`** `createWorkerServer(deps)`: HTTP server with `GET /health` and Socket.io at `/socket.io` (`polling` + `websocket`) on the Redis adapter. Dependencies (Redis, token verifier, role lookup) are injected, so tests run it without Clerk or Postgres.
- **Auth:** the handshake needs `auth.token`; the Clerk user id comes from the verified token (`src/auth.ts`, same key rules as `apps/api`), never from a client-sent `clerkId`. Without a valid token the connection is refused.
- **Rooms and events:** every socket joins `user:<clerkId>`. Client events: `ping` (→ `pong`), `subscribe:alerts` / `unsubscribe:alerts` (`alerts:sports`), `join:comments` / `leave:comments` (`comments:<eventId>`), `join:admin` (only `admin` and `superadmin` roles, answered with `admin:joined`). Sends `connected` on connect.
- **On connect:** `User.lastSignedInAt` is updated with `updateMany` (the row may not exist yet while signup syncs from Clerk).
- **Presence:** Redis sorted set `presence:sockets` (member `<clerkId>|<socketId>`, score = expiry, TTL 60 s). The worker refreshes its live sockets every 20 s and removes them on disconnect and on shutdown, so a crashed worker's users go offline within a minute.
- **Shutdown:** SIGTERM/SIGINT removes presence, closes Socket.io and the Redis connections.

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError` |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding`, phone normalisation, brand list |
| `@laneta/core/realtime` | Publishing side of live events: `emitToUser`, `emitToRoom`, `emitToAdmins`, `emitToAll` (typed by `@laneta/types`, delivered by the worker through Redis; they never throw and do nothing without `REDIS_URL`), and presence reads `isUserOnline`, `getOnlineUserIds`, `getOnlineUsersCount`, `getUserSocketCount`. Uses `@socket.io/redis-emitter`; its publish is wrapped because the emitter drops the promise, so a Redis outage would otherwise be an unhandled rejection. |

### @laneta/types

Shared by the API, the worker and the browsers: `ServerEventPayloads` / `ServerToClientEvents` (the 24 events the server sends), `ClientToServerEvents`, and `rooms` (the one place room names are spelled). Only `rooms` exists at runtime.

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
| Redis | In use when `REDIS_URL` is set: `@laneta/redis` (API rate limits, cache; optional, the API works without it), the worker and `@laneta/core/realtime` (Socket.io adapter and pub/sub, presence). BullMQ not yet | `@laneta/redis`, `apps/worker`, `@laneta/core` |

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
| `CLERK_SECRET_KEY` | api, worker | Clerk API; token verification when no JWT key |
| `CLERK_JWT_KEY` | api, worker | Optional: verify session tokens locally |
| `CLERK_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/clerk` |
| `CLERK_AUTHORIZED_PARTIES` | api, worker | Allowed `azp` origins, comma-separated |
| `INTERNAL_API_KEY` | api | `X-API-Key` for internal callers; also skips the general rate limit |
| `REDIS_URL` | api, redis, worker (required), core (realtime publish; without it emits do nothing) | Redis for rate limits, the cache and realtime; optional for the API |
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
| #7 | `user-profile` | `PATCH /api/user/me`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`; `@laneta/core/profile` |
| #10 | `sports` | `@laneta/sports` (provider contract, vendor registry, sports-service client), `/api/sports/*`, `GET /api/top-events` |
| #24 | `clerk-webhook-order` | `user.updated` re-reads the current Clerk user, so out-of-order deliveries can't overwrite newer data |
| #26 | `email` | Welcome and new-signup emails through Resend |
| #27 | `resend-webhook` | Resend delivery events update `EmailLog` |
| #28 | `watchlist` | `GET`/`POST /api/watchlist`, `PATCH`/`DELETE /api/watchlist/:eventId/:selectionName` |
| #30 | `errors` | Sentry error reporting, `withErrors`, JSON 404 for unknown `/api` paths |
| #32 | `rewards-points-core` | Single points writer, stations, referrals, 7 `/api/rewards` routes |
| #33 | `admin-core` | Admin users, role, ban, preferences, soft delete, stats, trends, audit log, search |
| #34 | `worker` | `apps/worker`: Socket.io server, realtime publisher, socket event types |

## Gaps against the target

| Target piece | Status |
|---|---|
| `withErrors` | Not started |
| `@laneta/core` services: email, campaigns, segments, rewards, tremendous, reports, topEvents, comments, affiliate, cacheService, sportsbook adapters, support, notifications/audit | Not started (sportsbook adapters begin in `sports` #10 as `@laneta/sports`) |
| `apps/worker` (Socket.io, cron, BullMQ) | Socket.io done (`worker` branch). Not started: node-cron schedulers, BullMQ consumers, deploy config. No API route publishes events yet and no frontend connects; the old server still runs all background work. Two replicas sharing rooms through the adapter and the real Clerk/Postgres path are untested |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/markets`, `ui`, `config` | Not started; created when a functionality first needs them. `packages/types` has the socket contracts only |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| Packages not in the target: `@laneta/redis` (in the code), `@laneta/sports` (branch #10) | An intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Sentry, Cloudflare, Railway services, CI, backups | Not started |
