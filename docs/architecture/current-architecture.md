# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-10, branch `admin-rewards` (based on `main` at `ef7f8c3`).

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET`/`PATCH /api/user/me`, `POST /api/user/onboarding`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`, `POST /api/unsubscribe`, `POST /api/webhooks/clerk`, `POST /api/webhooks/resend`, admin (`/api/admin/users*`, `stats`, `audit-log`, `search`, `email*`, `email-templates*`, `segments*`, `campaigns*`, `comments*`, `banned-words*`, `watchlist/*`, `notifications/*`, `system/health`), `GET /api/webhooks/genius/signup` and `/fd`, 11 player routes under `/api/rewards`, 14 admin routes under `/api/admin/rewards`, `POST /api/webhooks/tremendous` and 11 Tremendous admin routes under `/api/admin/rewards`; wrappers `withAuth`, `withRole`, `withApiKey`, `withRateLimit`; general rate limit on `/api/*` (`proxy.ts`) | sports, top events, watchlist, comments, hot games, other webhooks; `withErrors` |
| `packages/db` | Prisma schema (32 models, 25 enums), 34 migrations, subscription and rewards seeds, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `profile`, `email` (signup emails, unsubscribe), `email-events` (Resend delivery events), `admin`, `email-templates`, `segments`, `campaigns`, `comments-admin`, `admin-ops`, `rewards`, `tremendous` | everything else |
| `packages/redis` | Redis client, cache, rate limiter (Redis and in-memory) | — |
| `apps/client`, `apps/admin`, `apps/worker`, `apps/telegram-bot` | — | all |
| `packages/types`, `markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL, Redis | — |
| Deployment / CI | none in repo | Railway services, Cloudflare, GitHub Actions, Sentry, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · onboarding · profile · Clerk + Resend webhooks · admin · rewards · Tremendous webhook<br/>proxy.ts: rate limit /api/*]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · profile · email · email-events · admin · rewards · tremendous]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
      REDISPKG[@laneta/redis<br/>ioredis 5.11 · cache · rate limiter]
    end
  end

  FE[Frontends<br/>still the old apps] -- REST · Clerk Bearer --> API
  ADMINFE[Admin back office<br/>still the old app] -- REST · Clerk Bearer · admin roles --> API
  CLERK[Clerk] -. signed webhook · Svix .-> API
  API -- verifyToken · users API --> CLERK
  CORE -- fetch · orders, approvals, balance --> TREM[Tremendous]
  TREM -. signed webhook · HMAC .-> API
  RESEND[Resend] -. signed webhook · Svix .-> API

  API --> CORE
  API --> DB
  CORE --> DB
  DB -- SQL --> PG[(PostgreSQL)]
  CORE -- emails.send · idempotency key --> RESEND[Resend]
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
| `strict` | 2/hour | Per route with `withRateLimit`; `POST /api/rewards/stations/:id/claim` per user (`checkRateLimit` with `user:<id>` after auth) |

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
| `POST /api/webhooks/clerk` | Signed webhook (Svix, `CLERK_WEBHOOK_SECRET`) | `user.created` / `user.updated` / `user.deleted` keep `User` in sync, from the user Clerk has now (not the payload); a `user.updated` that finds no row creates it. Whichever event creates the row sends the signup emails (welcome + team notification), waiting at most 3s (`SIGNUP_EMAIL_WAIT_MS`) before answering; what is still sending finishes in the background. An email failure never fails the webhook. `user.deleted` is a **soft delete**: the row stays as `DELETED` with its details, onboarding is reset, the user's comments become `removed`, and everything else the user owns is deleted. The referral code saved at signup (`referredBy`) is applied once (`applySignupReferral`) on `user.created`, and on a `user.updated` that creates the row; an unknown or own code is logged. Known unfixable cases answer 200; other errors 500 so Svix retries. Idempotent | `users`, `email`, `rewards` |
| `POST /api/webhooks/resend` | Signed webhook (Svix, `RESEND_WEBHOOK_SECRET`) | Delivery events → `EmailLog` (found by `resendMessageId`, or the `email_log_id` tag, backfilled): `sent`, `delivered`, `bounced`, `failed`, `complained` set the status (only forward), `delivered`/`opened`/`clicked` set the first `deliveredAt`/`openedAt`/`clickedAt`. A hard (`Permanent`) bounce or complaint turns off all the user's email preferences. 400 bad/missing signature, 500 unexpected error (Resend retries), 200 `{ received: true }` (+ `skipped`). Idempotent. Deliveries are deduplicated by `svix-id` in Redis (`lib/webhook-dedup.ts`: claimed as `processing` for 5 min, `done` for 24h once handled, released on a 500). A repeat of a handled delivery answers 200 `skipped: "duplicate"`; a repeat while the first attempt is still running answers 409 so Resend retries later; without Redis every delivery is handled | `email-events` |
| `POST /api/webhooks/tremendous` | Signed webhook (`Tremendous-Webhook-Signature: sha256=<HMAC-SHA256 of the raw body>`, `TREMENDOUS_WEBHOOK_SECRET`, constant-time) | Order and reward events (real shape: `{ uuid, event, payload: { meta, resource }, created_utc }`, the order under `payload.meta`): the event is stored in `TremendousWebhookEvent` and applied **before** answering; statuses only move forward; an unknown order or an untracked event changes nothing; the player gets the delivered email once. 500 no secret, 401 `invalid signature`, 400 `malformed body`, 500 `Webhook handling failed` (storage or handler error, so Tremendous retries), 200 `{ received: true }` or `skipped: "duplicate"`. Not rate limited. The admin socket event waits for `apps/worker` | `tremendous` |

Tremendous admin routes (`apps/api/app/api/admin/rewards/`, wrapper `lib/tremendous-admin.ts`), all `admin` or `superadmin` through `withRole`. *Limited* = the `sensitive` policy (10 a minute per admin, in the shared `admin:<id>` bucket); every successful action writes its `AuditLog` row after the Tremendous or database step (`audit` in `lib/tremendous-admin.ts`; a failing audit write is logged, never turns a done payout into an error); *gated* = 503 `tremendous_disabled` unless `TREMENDOUS_ENABLED` is exactly `true`. Errors: a `TremendousError` keeps its status (`{ success: false, error, details? }`), anything else is 500 `Internal server error`. `:id` is the claim (a `UserStation`). The audit log entry and the socket events are not ported yet (admin-core, `apps/worker`).

| Route | Limited | Gated | Does | Core |
|---|---|---|---|---|
| `POST /claims/:id/approve-claim` | yes | yes | Creates the Tremendous order for a `claimed` station (400 otherwise, 402 balance, 502 Tremendous); resumes a `creating` order with the same external id; an existing order is returned unchanged | `tremendous` |
| `POST /claims/:id/approve-send` | yes | yes | Approves the pending order (`pending_approval` → `approved`, approver recorded) | `tremendous` |
| `POST /claims/:id/reject` | yes | yes | `{ reason? }`: rejects the approval (best effort), cancels the order, station back to `available` with the reason; only a `claimed` station and a `pending_approval` or `delivery_failed` order | `tremendous` |
| `GET /claims/:id/order` | no | no | The order with `redeemUrl`, costs, `dashboardUrl`, `isStale`, or `null` | `tremendous` |
| `PATCH /claims/:id/notes` | yes | no | `{ notes }` (null clears; 4000 characters) | `tremendous` |
| `POST /claims/:id/mark-delivered` | yes | **no** (so in-flight orders can be closed while payouts are paused) | `{ reason }` required: order `delivered` and station `fulfilled` together, from `approved`, `delivery_failed` or `flagged`; no email | `tremendous` |
| `POST /claims/:id/resync` | yes | yes | Asks Tremendous for the order and applies it like a webhook (fulfils, emails) | `tremendous` |
| `GET /stuck-orders` | no | no | Orders that probably missed a webhook | `tremendous` |
| `GET /webhook-events?status=` | no | no | The 100 newest stored events (`failed`, `processed`, `pending`) | `tremendous` |
| `POST /webhook-events/:id/replay` | yes | yes | Runs a stored event again; a replay that already took effect changes and sends nothing | `tremendous` |
| `GET /tremendous/balance` | no | no | Funding-source balance (60 s cache) | `tremendous` |
| `GET /api/webhooks/genius/signup`, `GET /api/webhooks/genius/fd` | `?secret=` = `GENIUS_POSTBACK_SECRET` (required; unset → 500), constant-time | Genius postback: the `ACTIVE` user with that `clickId` (`clickid`, `clickId`, `click_id`, `cid` or `subid`) gets `caliente_signup` (3) or `caliente_fd` (5) once via `awardPoints`. Always 200 (`unauthorized`, `clickid is required`, `matched: false`, `matched: true, awarded`), except 500 for a missing secret or a database error | `rewards` |

| `GET /api/rewards/tasks` | Signed in | Every reward task (inactive too) with `completedCount` and `isMaxed` | `rewards` |
| `GET /api/rewards/my-points` | Signed in | Total points and history, newest first (`id`, `type`, `points`, `description`, `createdAt`, `task`; no metadata or dedup key); `page` ≥ 1, `limit` 1–50 (bad values → defaults 1 / 20) | `rewards` |
| `GET /api/rewards/progress` | Signed in | Active stations with the user's status (`locked`/`available`/`claimed`/`rejected`/`fulfilled`) and `nextStation` | `rewards` |
| `GET /api/rewards/referral` | Signed in | The user's referral code (created on first call), `signupCount`, `pointsEarned` | `rewards` |
| `POST /api/rewards/apply-referral` | Signed in | Records a referral once per new user; 200 `processed` / `alreadyProcessed`, 400 `Referral code is required` / `Invalid or self-referral code` / `Referral code does not match the one used at signup` (`referredBy` holds another user's real code and this one differs; a stored typo or the user's own code isn't enforced) | `rewards` |
| `POST /api/rewards/feedback` | Signed in | Awards the feedback task once (text 10–2000, rating 1–5 optional); text and rating kept in the award's metadata | `rewards` |
| `POST /api/rewards/stations/:id/claim` | Signed in, 2/hour per user | `available → claimed` atomically, under the user's points lock; a reached active station with no `UserStation` row yet is unlocked first; 400 `Station not unlocked yet` / `Station already <status>` / `Station not available` | `rewards` |
| `POST /api/rewards/social-follow` | Signed in | Saves a `pending` follow claim, one per user and platform (twitter, instagram, tiktok, facebook, youtube; username 1–100 characters); 409 `Already claimed for this platform` with the claim's status, also for a parallel duplicate. No points until an admin verifies it | `rewards` |
| `GET /api/rewards/upload-post` | Signed in | The user's latest post submission, or `null` | `rewards` |
| `POST /api/rewards/upload-post` | Signed in | Saves `pending` post URLs (`instagramUrl`, `facebookUrl`, `tiktokUrl`, `twitterUrl`, `youtubeUrl`; http(s), at most 2048 characters, at least one) for admin review; 409 `Submission pending review` / `Already approved`. Check and insert under a per-user advisory lock, so parallel requests create one. No points until approved | `rewards` |
| `POST /api/rewards/telegram-join` | Signed in | `awardPoints` for `telegram_join` once (dedup key `telegram_join:<userId>`, username in metadata); 409 `Already claimed or task inactive` (the seeded task is inactive) | `rewards` |
| `GET /api/admin/users` | admin, superadmin, API key | Active users with laneta-server's filters (search, role, signupMethod, subscription, isBanned, onboardingCompleted, hasReferrer, created and last-signed-in ranges), sort, paging (limit 1–100), `?format=csv` of the page | `admin` |
| `GET /api/admin/users/:id` | admin+ | Profile, preferences, subscription, 20 latest email logs, up to 100 watchlist items, referral code, points (number), `referredByUser`, the 100 newest `referredUsers` (by `referredBy`); `segment` (active/cooling/dead). 404 for deleted users | `admin` |
| `PATCH /api/admin/users/:id/role` | superadmin | `{ role }`; not your own (except to superadmin); **the last superadmin can't be demoted** (serialized with an advisory lock). Sensitive rate limit (10 a minute per admin, shared with delete, in its own `admin:<id>` bucket apart from the admin's `PATCH /api/user/me`; API key not counted) | `admin` |
| `PATCH /api/admin/users/:id/ban` | admin+ | `{ isBanned }`; not yourself; admins can't be banned but can be unbanned. Applies on the user's next request (403 in `withAuth`) | `admin` |
| `PATCH /api/admin/users/:id/preferences` | admin+ | Boolean `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions`; creates a missing preferences row | `admin` |
| `DELETE /api/admin/users/:id` | superadmin | Not yourself or admins. Clerk `users.deleteUser` with `withClerkRetry` (404 = done, other errors → 502), then the same **soft delete** as `user.deleted`. Sensitive rate limit (10 a minute per admin, shared with role changes, `admin:<id>` bucket) | `admin`, `users` |
| `GET /api/admin/stats` | admin+ | totals, new users 7/30 days, onboarding, alerts, by role, by subscription, 10 newest; `onlineUsers: 0` until sockets exist | `admin` |
| `GET /api/admin/audit-log` | admin+ | Filters, paging, `?format=csv`; rows without an admin (API key) show an "Internal" stand-in. CSV exports (here and users) prefix text starting with `=`, `+`, `-`, `@`, tab or CR with `'`, so spreadsheets don't run it as a formula | `admin` |
| `GET /api/admin/search` | admin+ | `?q=` (2+ characters): 5 newest active users by email or name | `admin` |

Points are `Decimal(12,2)` in the database and JSON numbers in every response (`toPoints`).

Admin rewards (`/api/admin/rewards`, `lib/rewards-admin.ts`): admin or superadmin only (401 / 403; no internal API key, as in laneta-server). Every write records an `AuditLog` row through `recordAdminAction` (`rewardsAudit` in `lib/rewards-admin.ts`), inside the write's own transaction, with laneta-server's action names.

| Route | What it does | Core |
|---|---|---|
| `GET /tasks`, `PATCH /tasks/:id` | Every task with `_count.transactions`; update the fields sent (400 for bad values, 404 unknown id) | `rewards` |
| `GET`, `POST /stations`; `PATCH`, `DELETE /stations/:id` | Stations with `stats` (unlocked, available, claimed, fulfilled; one grouped query); create 201 (400 `name and pointsRequired are required`, 409 duplicate `pointsRequired`); update; delete refused while claimed or fulfilled (409 `Cannot delete station with N existing claims`), check and delete under a row lock | `rewards` |
| `GET /claims` | Station claims (default `claimed`), filters `status`, `stationId`, `userId`, `from`/`to` on `claimedAt`, sort, pages up to 200, with station, user and the raw Tremendous order. Not yet: `?format=csv` (#33's CSV helper) and the order's display fields (Tremendous branch) | `rewards` |
| `GET /social-claims`, `PATCH /social-claims/:id` | Follow claims (default `pending`); `verified` awards `social_follow` once per user and platform (dedup `social_follow:<userId>:<platform>`), in one transaction with the status | `rewards` |
| `GET /post-submissions`, `PATCH /post-submissions/:id` | Submissions (default `pending`, or `all`); approve or reject a still-pending one (conditional update: two reviews can't both succeed; 409 `Submission already <status>`); `approved` awards `upload_post` (50) once | `rewards` |
| `POST /bonus` | `bonus` transaction (metadata `awardedBy`), total and station unlocks under the user's points lock; 404 for an unknown or deleted user | `rewards` |
| `GET /stats`, `GET /users` | Totals, pending counts, top 10, per-type sums; users with points (search, pages, station progress). Points as numbers | `rewards` |

Not ported yet: the Tremendous payout routes (approve, send, reject, order, notes, mark delivered, resync, stuck orders, webhook events, replay, balance; on the `tremendous` branch), the `rewards:post_submission_reviewed` socket event (worker).

Deferred to later features: the testimonial email (24h after signup; will use Resend `scheduledAt`, QStash is not used), campaign counters and admin socket events on email events, PostHog events (`user_logged_in`, `onboarding_completed`, `user_profile_updated`, `alerts_toggled`, `affiliate_tracking_saved`, `reward_points_earned`), the organic affiliate click fallback, the `user:created` and `audit:action` admin socket events and `rewards:points_earned` user socket event, admin review of social follow claims and post submissions (and the points awarded on approval).

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`, `resend` 6.42. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError`. Internal: field rules shared by onboarding and profile (phone normalisation against `phoneCountry`, time zone, amount, minutes, email preferences, brand list) |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding` |
| `@laneta/core/profile` | `validateProfileUpdate`, `updateProfile` (one transaction, database writes only), `clerkNameUpdate`, `validateTracking`, `saveTracking`, `toggleAlerts` |
| `@laneta/core/admin` | Admin users (`listUsers`, `usersCsv`, `getUserDetail`, `changeUserRole`, `setUserBan`, `overrideUserPreferences`, `checkUserDelete`, `softDeleteUser`, `searchUsers`), `getAdminStats`, `listAuditLog` / `auditLogCsv`; audit rows written in the change's transaction. Active users only |
| `@laneta/core/email` | `sendSignupEmails` (never throws; optional `waitMs` cutoff, later emails reported `"pending"`), `sendWelcomeEmail` (writes `EmailLog` queued → sent / failed, only while the row is still `queued`, so a status the Resend webhook recorded first is kept; retries network, timeout, 5xx and rate-limit failures: 3 attempts of 5s max, ~1s/~3s backoff, same row and idempotency key), `SIGNUP_EMAIL_WAIT_MS`, `DEFAULT_RETRY`, `sendNewUserAdminNotification` (one attempt, 5s max), `EmailSender` (Resend by default, replaceable in tests), `EmailSendError`, `EmailConfigError`, `unsubscribeUser` (token check, `ACTIVE` users only, upserts preferences; `invalid_token` / `not_found` / `unsubscribed`), `UNSUBSCRIBE_PREFERENCES`. Internal: laneta-server's templates and layout, `EmailTemplate` subject overrides, HMAC unsubscribe tokens (same as laneta-server). Idempotency keys `welcome:<userId>`, `admin_new_user:<userId>` |
| `@laneta/core/email-events` | `applyResendEmailEvent` (zod-checked payload → `applied` / `skipped` / `ignored`; conditional writes, safe to repeat) |
| `@laneta/core/email` (reward delivered) | `sendRewardDeliveredEmail`: "your reward is on the way" (Spanish, `promotion` subject override, `EmailLog`, welcome-style retries, idempotency key `reward_delivered:<orderId>`, never throws); sent directly through Resend, not queued, since the email queue isn't on `main` |
| `@laneta/core/tremendous` | Gift-card payouts for claimed stations. `createOrderForClaim` (order row `creating` under a lock, `POST /orders` with our `external_id`, answer saved; a failure leaves it `creating` and the retry reuses the id), `approveSend`, `rejectClaim` (station back to `available`; only a `claimed` station, only a `pending_approval` or `delivery_failed` order), `syncOrderStatus`, `markDeliveredManually`, `getBalance` (60 s cache), `ensureSufficientBalance` (amount + 5%, a balance in another currency, such as a USD funding source, skips the check and Tremendous decides), `findStuckOrders`, `decorateOrder`, `updateAdminNotes`. **`applyOrderStatus` is the only writer of an order's status**: it locks the order, checks `canTransition` (final states never change, no moves backwards) and updates the order and its station in one transaction (`delivered` fulfils the station; `canceled` / `order_failed` free it and detach the order); returns `changed` so callers send sockets and emails once. Webhooks: `verifyWebhookSignature` (`sha256=` HMAC, constant time), `handleWebhookEvent` (matched by order id, reward id or external id), `recordAndProcessWebhook` (event stored first; a storage error is thrown; an unfinished event is processed again when retried), `replayWebhookEvent`. Client: `fetch`, 15 s timeout, 3 attempts on network, 429 and 5xx, no bodies in logs. Amounts: 1 point = 1 MXN, rounded up to whole pesos, 1 to `TREMENDOUS_MAX_AMOUNT`. `notifyOrderChange` emails the player once when Tremendous delivers (webhook, sync, sweep, replay; not for a hand-closed order); `runStuckOrderSweep` re-syncs stuck orders (no cron yet); `listWebhookEvents`. Not wired yet: socket events and the cron (`apps/worker`), the audit log (admin-core) |
| `@laneta/core/rewards` | `awardPoints`: **the only writer of earned points**. Per-user `pg_advisory_xact_lock`, then in one transaction: user `ACTIVE`, task active, dedup key, `maxPerUser`, `cooldownHours`, `PointTransaction`, `UserPoints.totalPoints` increment, unlock of every active station reached; returns `null` when skipped (a `dedupKey` unique violation is a skip; any other error throws). Also `getTasksForUser`, `getUserTransactions`, `getUserTotalPoints`, `getUserProgress`, `claimStation` (atomic, under the points lock, unlocks a reached station first), `getReferralStats`, `applyReferral` (once per user via `User.referralAppliedAt`; refuses a code that differs from another user's real code in `referredBy`), `applySignupReferral` (the signup `referredBy` code, once), `creditGeniusConversion` and `extractClickId` (Genius postbacks), `claimSocialFollow`, `submitPost`, admin rewards (`listTasksForAdmin`, `updateTask`, station CRUD and `listStationsWithStats`, `listStationClaims`, `reviewSocialClaim`, `reviewPostSubmission`, `awardBonusPoints`, `getRewardsStats`, `listRewardsUsers`, with a `RewardsAudit` hook) (per-user advisory lock `post-submission:<userId>`), `getLatestPostSubmission`, validation, and `format*` / `toPoints` (Decimal → number) |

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
- **32 models, 25 enums, 34 migrations.** The first 23 are the old server's migrations, unchanged; then:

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
| `20261209120000_remove_daily_stats` | Drops `DailyStats` and `TelegramDailyStats` (and their rows): the daily stats snapshots are not part of the new system (user's decision) |
| `20261209130000_deactivate_email_reply_task` | Data only: `email_reply` task `isActive = false` (it was earned through inbound email, which was dropped; nothing can award it) |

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
| Redis | In use when `REDIS_URL` is set; optional (the API works without it) | `@laneta/redis`: rate limits, cache; Resend webhook dedup (`webhook:svix:<id>`) |

## External services

| Service | Status | Used for |
|---|---|---|
| Clerk | In use | Token verification, users API, `user.*` webhooks |
| Resend | In use (`@laneta/core/email`, `/api/webhooks/resend`) | Welcome email and new-signup notification; delivery events update `EmailLog` |
| QStash | **Not used** | laneta-server used it only to delay the testimonial email; Resend `scheduledAt` replaces it |
| Genius (affiliate network) | In use (`/api/webhooks/genius/*`) | Postbacks for Caliente signups and first deposits award points |
| Tremendous | In use (`@laneta/core/tremendous`, `/api/webhooks/tremendous`, `/api/admin/rewards`); no cron or socket events yet | Reward payouts: orders, approvals, balance, webhooks |
| Sportsbooks / sports service, Genius, Chatbase, OpenAI, Perplexity, PostHog, Telegram, Sentry | Not yet | — |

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
| `RESEND_API_KEY` | api | Resend; without it signup emails fail and are logged |
| `UNSUBSCRIBE_SECRET` | api | Signs and checks unsubscribe links; required for user emails and `POST /api/unsubscribe` (no fallback). Must be laneta-server's value so old links keep working |
| `ADMIN_NOTIFY_EMAILS` | api | New-signup notification recipients, comma-separated; empty: not sent |
| `EMAIL_FROM`, `EMAIL_REPLY_TO` | api | Optional sender overrides |
| `CLIENT_URL`, `APP_BASE_URL`, `ADMIN_BASE_URL` | api | Optional link bases in emails (`/unsubscribe`, app, admin) |
| `EMAIL_LOGO_URL`, `FOUNDER_PHOTO_URL` | api | Optional images in emails |
| `RESEND_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/resend` |
| `TREMENDOUS_API_KEY`, `TREMENDOUS_FUNDING_SOURCE_ID`, `TREMENDOUS_CAMPAIGN_ID` | core (api) | Required to call Tremendous; a missing one is a 500 naming it |
| `TREMENDOUS_BASE_URL` | core (api) | Tremendous API; defaults to the sandbox, but must be set when `NODE_ENV=production` |
| `TREMENDOUS_WEBHOOK_SECRET` | api | Signing secret of the Tremendous webhook; required (no skipped check) |
| `TREMENDOUS_ENABLED` | core (api, worker) | Admin payout actions and the stuck-order sweep run only when exactly `true` |
| `TREMENDOUS_DELIVERY_METHOD`, `TREMENDOUS_MAX_AMOUNT`, `TREMENDOUS_LOW_BALANCE_CENTS` | core | Optional: `EMAIL`, 10000 whole MXN, 100000 cents |
| `GENIUS_POSTBACK_SECRET` | api | Required by `/api/webhooks/genius/*` (the `secret` query parameter); same value as laneta-server |
| `REDIS_URL` | api, redis | Redis for rate limits, the cache and webhook dedup; optional |
| `RATE_LIMIT_ENABLED` | api | `false` turns rate limits off |
| `TEST_REDIS_URL` | redis (tests) | Test Redis; must use DB 15 |

## Deployment and CI

Nothing in the repo yet: no Dockerfiles, Railway config or GitHub Actions. Production still runs the old system ([legacy-architecture.md](legacy-architecture.md)).

## In flight (open PRs)

Built on their branches, not in `main` yet. Each branch's own copy of this file describes its additions.

| PR | Branch | Adds |
|---|---|---|
| #10 | `sports` | `@laneta/sports` (provider contract, vendor registry, sports-service client), `/api/sports/*`, `GET /api/top-events` |
| #28 | `watchlist` | `GET`/`POST /api/watchlist`, `PATCH`/`DELETE /api/watchlist/:eventId/:selectionName` |
| #30 | `errors` | Sentry error reporting, `withErrors`, JSON 404 for unknown `/api` paths |
| #32 | `rewards-points-core` | Single points writer, stations, referrals (also applied from the Clerk webhook), social tasks, 11 `/api/rewards` routes, Genius postbacks, 14 `/api/admin/rewards` routes |
| #33 | `admin-core` | Admin users, role, ban, preferences, soft delete, stats, audit log, search |
| #34 | `worker` | `apps/worker`: Socket.io server, realtime publisher, socket event types |

## Gaps against the target

| Target piece | Status |
|---|---|
| `withErrors` | Not started |
| `@laneta/core` services: email beyond signup, delivery events and unsubscribe (testimonial, queued alerts), campaigns, segments, rewards (points, stations, referrals, social tasks and the 14 admin rewards routes are in the code), tremendous (in the code: core, webhook route, 11 admin routes, delivered email, sweep function; not yet: the cron job and socket events, which need `apps/worker` #34), reports, topEvents, comments, affiliate, cacheService, sportsbook adapters, support, notifications/audit | Not started (sportsbook adapters begin in `sports` #10 as `@laneta/sports`) |
| `apps/worker` (Socket.io, cron, BullMQ) | Not started; the old server still runs all background work |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/types`, `markets`, `ui`, `config` | Not started; created when a functionality first needs them |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| `DailyStats`, `TelegramDailyStats` models, laneta-server's `dailyStatsSnapshot` job and the admin trends | **Deliberately removed** by the user (2026-12-09) in `remove-daily-stats`: not part of the new system; tables dropped |
| Packages not in the target: `@laneta/redis` (in the code), `@laneta/sports` (branch #10) | An intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Sentry, Cloudflare, Railway services, CI, backups | Not started |
| QStash (listed among the target's external services) | **Deliberately not used**: Resend `scheduledAt` covers the only delayed email; BullMQ covers queued work |
