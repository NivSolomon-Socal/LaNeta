# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-07, branch `admin-core` (merged with `dev`: `errors` and `redis`).

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET /api/user/me`, `POST /api/user/onboarding`, `POST /api/webhooks/clerk`, admin core (`/api/admin/users*`, `stats`, `stats/trends`, `audit-log`, `search`), JSON 404 for unknown `/api/*`; wrappers `withAuth`, `withRole`, `withApiKey`, `withErrors`; Sentry error reporting | sports, top events, rest of `/api/user`, rewards, watchlist, comments, unsubscribe, support, other admin routes (rewards, campaigns, segments, email templates, comments moderation, email/notifications/system), other webhooks; `withRateLimit` |
| `packages/db` | Prisma schema (34 models, 25 enums), 31 migrations, subscription seed, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `admin`, `errors` | everything else |
| `apps/client`, `apps/admin`, `apps/worker`, `apps/telegram-bot` | — | all |
| `packages/types`, `markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL | Redis |
| Ops | Sentry (errors, `apps/api`) | Railway services, Cloudflare, GitHub Actions, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · onboarding · Clerk webhook · admin]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · admin · errors]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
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
| Tests | Vitest 5 per workspace; DB tests run migrations against `TEST_DATABASE_URL` (its name must contain `test`). |
| Packages | Consumed as TypeScript source (`exports` → `./src/*.ts`); no build step |
| Claude workflow | `.claude/` skills (`/migrate`, `/next`, `/verify`, `/pr-check`, `/build-log`, `/architecture`, …), hooks, `docs/build-log/`, `docs/architecture/` |

## apps/api

Next.js **16.4.6**, React 19, route handlers under `app/api/`. Dev and start on port **4000**. `reactStrictMode`, `poweredByHeader: false`, wrapped in `withSentryConfig`. Depends on `@laneta/core`, `@laneta/db`, `@clerk/backend` 3.34, `@sentry/nextjs` 11.23.

### Route wrappers (`lib/auth.ts`)

Per-route wrappers on the Node runtime (not edge middleware), replacing the old `requireAuthentication` + `attachUser` + `requireRole` + `allowInternalApiKey`.

| Wrapper | Behavior |
|---|---|
| `withAuth(handler, { allowApiKey?, allowMissingUser? })` | Verifies `Authorization: Bearer` with `@clerk/backend` `verifyToken`: locally with `CLERK_JWT_KEY` when set, else through `CLERK_SECRET_KEY`; checks `azp` against `CLERK_AUTHORIZED_PARTIES`. Loads the user through `@laneta/core/users`. 401 for no/invalid token, missing user, or `status !== ACTIVE` (deleted); 403 if banned. Passes an `AuthContext`: `user`, `pending` (signed in, no DB row yet) or `internal` |
| `withRole(roles, handler, { allowApiKey? })` | `withAuth` + role check (403) |
| `withApiKey(handler)` | Internal only: timing-safe `X-API-Key` vs `INTERNAL_API_KEY` |

Errors use `{ success: false, error }` (`lib/http.ts`), matching the old server so the existing frontends keep working. `lib/clerk.ts` maps Clerk users and webhook payloads to `@laneta/core/users` inputs.

### Error handling and Sentry (`lib/errors.ts`, `lib/sentry.ts`, `instrumentation.ts`)

| Piece | Behavior |
|---|---|
| `withErrors(handler, where?)` | Catches anything the handler throws, reports it, answers `500 { success: false, error: "Internal server error" }`. The error's message never reaches the client. Used by `/api/health`; `withAuth` doesn't include it yet |
| `reportError(error, { where, method?, userId?, … })` | Sets Sentry tags `where` / `method` and the user id on a scope, then logs once through `@laneta/core/errors` |
| Sentry init (`sentry.server.config.ts`, from `instrumentation.ts` `register`) | Only when `SENTRY_DSN` is set; Node runtime only. Errors only (no tracing). `dataCollection` off for user info, cookies, bodies and query strings; request headers minus `authorization`, `cookie`, `x-api-key`, `svix-signature`; `beforeSend` (`scrubEvent`) removes the same again and keeps only `user.id`. Environment: `SENTRY_ENVIRONMENT` → `RAILWAY_ENVIRONMENT_NAME` → `NODE_ENV`; release: `SENTRY_RELEASE` → `RAILWAY_GIT_COMMIT_SHA` |
| `captureConsoleIntegration` (level `error`) | Every `console.error` becomes a Sentry event (an `Error` argument keeps its stack), so the routes' own catch-and-log blocks are reported unchanged |
| `onRequestError = captureRequestError` | Reports errors a route throws without catching |
| Source maps | `withSentryConfig` uploads them at build time only when `SENTRY_AUTH_TOKEN` is set |

### Routes

| Route | Access | Does | Core |
|---|---|---|---|
| `GET /api/health` | Public | `SELECT 1` through Prisma. `200 { status: "ok", db: "ok" }` or `503 degraded`; `withErrors` | — |
| `GET /api/user/me` | Signed in | The user's profile (`{ success, user }`). If the `user.created` webhook hasn't arrived yet, creates the user from Clerk data or links an existing `ACTIVE` row with the same email (409 if that email belongs to another live Clerk account); re-checks the ban after linking | `users` |
| `POST /api/user/onboarding` | Signed in | Saves the onboarding answers with a **required** E.164 phone number and marks onboarding complete, atomically. 404 no user, 400 already completed, 400 `Validation failed` with `details`. `amountToBet` optional, default 100 | `onboarding` |
| `/api/*` (any other path, GET/POST/PUT/PATCH/DELETE) | Public | `404 { success: false, error: "Route not found" }` instead of Next.js's HTML page; real routes always win (`app/api/[...slug]`) | — |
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

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`. Never imports Sentry. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError` |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding`, phone normalisation, brand list |
| `@laneta/core/admin` | Admin users (`listUsers`, `usersCsv`, `getUserDetail`, `changeUserRole`, `setUserBan`, `overrideUserPreferences`, `checkUserDelete`, `softDeleteUser`, `searchUsers`), `getAdminStats`, `getStatsTrends`, `listAuditLog` / `auditLogCsv`; audit rows written in the change's transaction. Active users only |
| `@laneta/core/errors` | `reportError(error, { where, … })` (never throws), `setErrorReporter` (for apps without Sentry's console integration). Default: `console.error("[where]", error)` |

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
| Redis | Not in `main` yet | — |

## External services

| Service | Status | Used for |
|---|---|---|
| Clerk | In use | Token verification, users API, `user.*` webhooks |
| Sentry | In use when `SENTRY_DSN` is set | `apps/api` errors (replaces the old SMTP error emails) |
| Sportsbooks / sports service, Resend, QStash, Tremendous, Genius, Chatbase, OpenAI, Perplexity, PostHog, Telegram | Not yet | — |

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | api, db | PostgreSQL |
| `TEST_DATABASE_URL` | db (tests) | Test database; name must contain `test` |
| `CLERK_SECRET_KEY` | api | Clerk API; token verification when no JWT key |
| `CLERK_JWT_KEY` | api | Optional: verify session tokens locally |
| `CLERK_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/clerk` |
| `CLERK_AUTHORIZED_PARTIES` | api | Allowed `azp` origins, comma-separated |
| `INTERNAL_API_KEY` | api | `X-API-Key` for internal callers |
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
| `withRateLimit` | On `redis` (#8) |
| `withErrors` | In the code; not yet inside `withAuth` / `withRole` (follow-up after `redis` #8, which also changes `lib/auth.ts`) |
| `@laneta/core` services: email, campaigns, segments, rewards, tremendous, reports, topEvents, comments, affiliate, cacheService, sportsbook adapters, support, notifications | Not started; audit is in the code (`@laneta/core/admin`, written by admin core) (sportsbook adapters begin in `sports` #10 as `@laneta/sports`) |
| `apps/worker` (Socket.io, cron, BullMQ) | Not started; the old server still runs all background work |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/types`, `markets`, `ui`, `config` | Not started; created when a functionality first needs them |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| Packages not in the target: `@laneta/redis`, `@laneta/sports` | On branches #8 and #10; an intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Redis, Cloudflare, Railway services, CI, backups | Not started |
| Sentry | Wired in `apps/api`; the Sentry project, `SENTRY_DSN` and alert rules are ops steps. Not in the worker or frontends yet |
