# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-07, branch `rewards-points-core` (integration into `dev`; state of `main` at `50a6d54` plus `errors`, `redis`, `email`, `resend-webhook`, `clerk-webhook-order`, `user-profile`).

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET`/`PATCH /api/user/me`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`, `POST /api/user/onboarding`, `POST /api/webhooks/clerk`, `POST /api/webhooks/resend`, 7 player routes under `/api/rewards`, JSON 404 for unknown `/api/*`; wrappers `withAuth`, `withRole`, `withApiKey`, `withErrors`; Sentry error reporting | sports, top events, rest of `/api/user` (delete), rewards social tasks (social-follow, upload-post, telegram-join), watchlist, comments, unsubscribe, support, all admin routes, other webhooks; `withRateLimit` |
| `packages/db` | Prisma schema (34 models, 25 enums), 32 migrations, subscription and rewards seeds, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `profile`, `rewards`, `errors`, `email` (signup emails), `email-events` (Resend delivery events) | everything else |
| `apps/client`, `apps/admin`, `apps/worker`, `apps/telegram-bot` | — | all |
| `packages/types`, `markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL | Redis |
| Ops | Sentry (errors, `apps/api`) | Railway services, Cloudflare, GitHub Actions, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · tracking · alerts · subscription · onboarding · Clerk + Resend webhooks · rewards]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · profile · rewards · errors · email · email-events]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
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

Next.js **16.4.6**, React 19, route handlers under `app/api/`. Dev and start on port **4000**. `reactStrictMode`, `poweredByHeader: false`, wrapped in `withSentryConfig`. Depends on `@laneta/core`, `@laneta/db`, `@clerk/backend` 3.34, `@sentry/nextjs` 11.23, `svix` 2.11 (Resend webhook signatures).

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
| `GET /api/user/me` | Signed in | The user's profile (`{ success, user }`). If the `user.created` webhook hasn't arrived yet, creates the user from Clerk data or links an existing `ACTIVE` row with the same email (409 if that email belongs to another live Clerk account); re-checks the ban after linking. When it creates the user, it sends the signup emails | `users`, `email` || `PATCH /api/user/me` | Signed in | Updates profile fields and email preferences in one transaction (`phoneNumber` checked against optional `phoneCountry`, default Mexico; a phone number can be replaced, not removed; an unknown `timeZone` is dropped, a malformed one is 400). A changed name is pushed to Clerk inside the transaction: Clerk fails → rollback and 502, nothing saved. Creates a missing `UserPreferences` row with `promotions` off | `profile` |
| `PATCH /api/user/tracking` | Signed in | First-touch attribution: saves `clickId`, `network` and `area` (stored as `referredBy`), each only while still empty; 200 "Tracking already set" if both click id and network exist. The organic click fallback is deferred | `profile` |
| `POST /api/user/alerts/toggle` | Signed in | Turns alerts on or off; creates a missing `UserPreferences` row (promotions off) | `profile` |
| `GET /api/user/subscription` | Signed in | The user's subscription status | `profile` |
| `POST /api/user/onboarding` | Signed in | Saves the onboarding answers with a **required** E.164 phone number and marks onboarding complete, atomically. 404 no user, 400 already completed, 400 `Validation failed` with `details`. `amountToBet` optional, default 100 | `onboarding` |
| `/api/*` (any other path, GET/POST/PUT/PATCH/DELETE) | Public | `404 { success: false, error: "Route not found" }` instead of Next.js's HTML page; real routes always win (`app/api/[...slug]`) | — |
| `POST /api/webhooks/clerk` | Signed webhook (Svix, `CLERK_WEBHOOK_SECRET`) | `user.created` / `user.updated` / `user.deleted` keep `User` in sync; `user.updated` re-reads the current Clerk user (brief Clerk errors retried in the request), so late or retried events cannot overwrite newer data. A `user.created` that creates the row sends the signup emails (welcome + team notification); an email failure never fails the webhook. `user.deleted` is a **soft delete**: the row stays as `DELETED` with its details, onboarding is reset, the user's comments become `removed`, and everything else the user owns is deleted. Known unfixable cases answer 200; other errors 500 so Svix retries. Idempotent | `users` |
| `GET /api/rewards/tasks` | Signed in | Every reward task (inactive too) with `completedCount` and `isMaxed` | `rewards` |
| `GET /api/rewards/my-points` | Signed in | Total points and history, newest first; `page` ≥ 1, `limit` 1–50 (bad values → defaults 1 / 20) | `rewards` |
| `GET /api/rewards/progress` | Signed in | Active stations with the user's status (`locked`/`available`/`claimed`/`rejected`/`fulfilled`) and `nextStation` | `rewards` |
| `GET /api/rewards/referral` | Signed in | The user's referral code (created on first call), `signupCount`, `pointsEarned` | `rewards` |
| `POST /api/rewards/apply-referral` | Signed in | Records a referral once per new user; 200 `processed` / `alreadyProcessed`, 400 `Referral code is required` / `Invalid or self-referral code` | `rewards` |
| `POST /api/rewards/feedback` | Signed in | Awards the feedback task once (text 10–2000, rating 1–5 optional); text and rating kept in the award's metadata | `rewards` |
| `POST /api/rewards/stations/:id/claim` | Signed in | `available → claimed` atomically; 400 `Station not unlocked yet` / `Station already <status>` / `Station not available` | `rewards` |

Points are `Decimal(12,2)` in the database and JSON numbers in every response (`toPoints`).

Deferred to later features: the testimonial email (24h after signup; will use Resend `scheduledAt`, QStash is not used), PostHog events (`user_logged_in`, `onboarding_completed`, `reward_points_earned`), applying the Clerk-metadata referral code in the webhook, the `user:created` admin socket event and `rewards:points_earned` user socket event, the claim rate limit (2/hour, with Redis).

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`, `resend` 6.42. Never imports Sentry. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError`; field rules shared by onboarding and profile (`users/fields.ts`: phone normalisation and check, amount, minutes, time zone, email preferences, brand list) |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding` |
| `@laneta/core/profile` | `validateProfileUpdate`, `validateTracking` (zod), `updateProfile` (with a `beforeCommit` hook inside the transaction), `clerkNameUpdate`, `saveTracking`, `toggleAlerts` |
| `@laneta/core/email` | `sendSignupEmails` (never throws), `sendWelcomeEmail` (writes `EmailLog` queued → sent / failed), `sendNewUserAdminNotification`, `EmailSender` (Resend by default, replaceable in tests), `EmailSendError`, `EmailConfigError`. Internal: laneta-server's templates and layout, `EmailTemplate` subject overrides, HMAC unsubscribe tokens (same as laneta-server). Idempotency keys `welcome:<userId>`, `admin_new_user:<userId>` |
| `@laneta/core/email-events` | `applyResendEmailEvent` (zod-checked payload → `applied` / `skipped` / `ignored`; conditional writes, safe to repeat) |
| `@laneta/core/rewards` | `awardPoints`: **the only writer of earned points**. Per-user `pg_advisory_xact_lock`, then in one transaction: user `ACTIVE`, task active, dedup key, `maxPerUser`, `cooldownHours`, `PointTransaction`, `UserPoints.totalPoints` increment, unlock of every active station reached; returns `null` when skipped. Also `getTasksForUser`, `getUserTransactions`, `getUserTotalPoints`, `getUserProgress`, `claimStation` (atomic), `getReferralStats`, `applyReferral` (once per user via `User.referralAppliedAt`), validation, and `format*` / `toPoints` (Decimal → number) |
| `@laneta/core/errors` | `reportError(error, { where, … })` (never throws), `setErrorReporter` (for apps without Sentry's console integration). Default: `console.error("[where]", error)` |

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
| Redis | Not in `main` yet | — |

## External services

| Service | Status | Used for |
|---|---|---|
| Clerk | In use | Token verification, users API, `user.*` webhooks |
| Resend | In use (`@laneta/core/email`, `@laneta/core/email-events`) | Welcome email and new-signup notification; delivery events arrive at `/api/webhooks/resend` and update `EmailLog` |
| QStash | **Not used** | laneta-server used it only to delay the testimonial email; Resend `scheduledAt` replaces it |
| Sentry | In use when `SENTRY_DSN` is set | `apps/api` errors (replaces the old SMTP error emails) |
| Sportsbooks / sports service, Tremendous, Genius, Chatbase, OpenAI, Perplexity, PostHog, Telegram | Not yet | — |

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
| `RESEND_API_KEY` | api | Resend; without it signup emails fail and are logged |
| `UNSUBSCRIBE_SECRET` | api | Signs unsubscribe links; required for user emails (no fallback) |
| `ADMIN_NOTIFY_EMAILS` | api | New-signup notification recipients, comma-separated; empty: not sent |
| `EMAIL_FROM`, `EMAIL_REPLY_TO` | api | Optional sender overrides |
| `CLIENT_URL`, `APP_BASE_URL`, `ADMIN_BASE_URL` | api | Optional link bases in emails (`/unsubscribe`, app, admin) |
| `EMAIL_LOGO_URL`, `FOUNDER_PHOTO_URL` | api | Optional images in emails |
| `RESEND_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/resend` |
| `SENTRY_DSN` | api | Turns Sentry on; empty = nothing sent |
| `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` | api | Optional; default to Railway's environment name and commit SHA |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | api (build) | Source map upload; skipped without the token |

## Deployment and CI

Nothing in the repo yet: no Dockerfiles, Railway config or GitHub Actions. Sentry is configured in code (see `apps/api`), but needs a project and `SENTRY_DSN` on Railway. Production still runs the old system ([legacy-architecture.md](legacy-architecture.md)).

## In flight (open PRs)

Built on their branches, not in `main` yet. Each branch's own copy of this file describes its additions.

| PR | Branch | Adds |
|---|---|---|
| #8 | `redis` | `@laneta/redis` (client, cache, rate limiter), rate limits on `/api/*`, `withRateLimit`, Redis in `/api/health` |
| #10 | `sports` | `@laneta/sports` (provider contract, vendor registry, sports-service client), `/api/sports/*`, `GET /api/top-events` |
| #24 | `clerk-webhook-order` | `user.updated` re-reads the current Clerk user, so out-of-order deliveries can't overwrite newer data |
| #26 | `email` | `@laneta/core/email` (Resend): welcome and new-signup emails from the Clerk webhook and `/me` |
| #27 | `resend-webhook` | `POST /api/webhooks/resend`, `@laneta/core/email-events`: delivery events update `EmailLog` |
| #28 | `watchlist` | `GET/POST /api/watchlist`, `PATCH/DELETE /api/watchlist/:eventId/:selectionName`; `@laneta/core/watchlist` |
| #32 | `rewards-points-core` | Points writer, stations, referrals, 7 `/api/rewards` routes (this branch) |

## Gaps against the target

| Target piece | Status |
|---|---|
| `withRateLimit` | On `redis` (#8) |
| `withErrors` | In the code; not yet inside `withAuth` / `withRole` (follow-up after `redis` #8, which also changes `lib/auth.ts`) |
| `@laneta/core` services: email beyond signup and delivery events (testimonial, unsubscribe, queued alerts), campaigns, segments, rewards (points, stations and referrals are in the code; social tasks, admin rewards and payouts are not), tremendous, reports, topEvents, comments, affiliate, cacheService, sportsbook adapters, support, notifications/audit | Not started (sportsbook adapters begin in `sports` #10 as `@laneta/sports`) |

| `apps/worker` (Socket.io, cron, BullMQ) | Not started; the old server still runs all background work |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/types`, `markets`, `ui`, `config` | Not started; created when a functionality first needs them |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| Packages not in the target: `@laneta/redis`, `@laneta/sports` | On branches #8 and #10; an intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Redis, Cloudflare, Railway services, CI, backups | Not started |
| Sentry | Wired in `apps/api`; the Sentry project, `SENTRY_DSN` and alert rules are ops steps. Not in the worker or frontends yet |
| QStash (listed among the target's external services) | **Deliberately not used**: Resend `scheduledAt` covers the only delayed email; BullMQ covers queued work |
