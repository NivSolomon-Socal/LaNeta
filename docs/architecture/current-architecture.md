# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-17, branch `admin-client` (stacked on `client`, which is based on `main` at `bf78b08`; `client` with `onboarding-fixes` #76 and `realtime-fixes` #77 merged in): `apps/admin`, the admin back office from `laneta-admin-main` on Next 16 and Clerk 7, with the features that have no API yet shown disabled. Earlier on `client`: `apps/client` (the player app), onboarding enforcement and per-player rate limits (#76), per-user notifications, fresh socket tokens and first-click affiliate params with 1-year cookies (#77), and the worker's local `.env.local` loading.

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET`/`PATCH /api/user/me`, `POST /api/user/onboarding`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`, `POST /api/unsubscribe`, comments (`/api/events/:eventId/comments`, `/api/comments/*`, 7 routes), `GET/POST /api/watchlist`, `PATCH/DELETE /api/watchlist/:eventId/:selectionName`, `POST /api/webhooks/clerk`, `POST /api/webhooks/resend`, `/api/sports/*`, `GET /api/top-events`, `POST /api/top-events/populate`, `GET /api/admin/hot-games`, `POST /api/admin/hot-games/trigger` (501 until a worker registers the trigger; not wired yet); wrappers `withAuth`, `withRole`, `withApiKey`, `withRateLimit`; CORS (`ALLOWED_ORIGINS`) and general rate limit on `/api/*` (`proxy.ts`), `/api/admin/*` (users, stats, audit log, search, email, email templates, engagement segments, comment moderation, watchlist, notifications, system health, hot games) | rewards, support, other admin routes, other webhooks; `withErrors` |
| `packages/db` | Prisma schema (32 models, 25 enums), 34 migrations, subscription and banned-word seeds, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `profile`, `email` (signup emails, unsubscribe), `email-events` (Resend delivery events), `email-queue` (BullMQ email queue), `hot-games` (hot-game alerts), `comments`, `odds-watchlist` (odds-movement check and email, from `sports` #10), `realtime` (publish live events, presence reads), `watchlist`, `admin`, `email-templates`, `comments-admin`, `admin-ops` | everything else |
| `packages/redis` | Redis client, cache, rate limiter (Redis and in-memory) | — |
| `packages/sports` | Provider contract, vendor registry, La Neta sports-service provider, odds-feed provider and the top-events pipeline | scheduler cron and hot-game alert wiring (`apps/worker`) |
| `apps/worker` | Socket.io server (Redis adapter, Clerk-verified), presence, `/health`; cron runner (node-cron, Redis lock) and BullMQ consumer runner; the `email` and `comment-moderation` queue consumers; the `hot-game-alerts`, `odds-watchlist` and `digest` (weekly suppression) cron jobs; job status published to Redis and manual runs requested by the admin API | the other jobs themselves (schedulers) |
| `apps/client` | The player app from `laneta-client-main` (Next.js 16, React 19, Clerk 7): pages, its own `/api/*` routes that call `apps/api`, Socket.io notifications from `apps/worker`, browser PostHog | the landing pages (`laneta-lp-dev`) as a route group; rewards (waits for the API) |
| `apps/admin` | The back office from `laneta-admin-main` (Next.js 16, React 19, Clerk 7): every page, calling `/api/admin/*` and joining the worker's admin room; campaigns, rewards, Tremendous, reports, support, trends and promotion/broadcast/re-engagement emails visible but disabled until their API exists | turning those features on as their APIs land |
| `apps/telegram-bot` | — | all |
| `packages/types` | Socket event contracts, room names | API request/response types |
| `packages/markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL, Redis (API cache and rate limits; sports answers; worker socket adapter, presence, cron locks, BullMQ) | — |
| Deployment / CI | none in repo | Railway services, Cloudflare, GitHub Actions, Sentry, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · onboarding · watchlist · comments · Clerk + Resend webhooks · sports · top-events · admin<br/>proxy.ts: CORS + rate limit /api/*]
      CLIENT[apps/client<br/>Next.js 16 · React 19 · Clerk 7 · :3000<br/>player app · own /api/* routes call apps/api]
      WORKER[apps/worker<br/>Node · Socket.io · :4100<br/>Clerk-verified · presence · /health<br/>cron runner · BullMQ consumers<br/>hot-game alerts Mon/Thu 09:00]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · profile · email · email-events · email-queue · hot-games · odds-watchlist · comments · realtime · watchlist · admin · admin-ops · email-templates · comments-admin]
      TYPES[@laneta/types<br/>socket events · rooms]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
      REDISPKG[@laneta/redis<br/>ioredis 5.11 · cache · rate limiter]
      SPORTSPKG[@laneta/sports<br/>provider contract · vendor registry]
    end
  end

  CLIENT -- REST · Clerk Bearer --> API
  ADMINFE[apps/admin<br/>Next.js 16 · React 19 · Clerk 7 · :3001<br/>back office · disabled features send no requests] -- REST · Clerk Bearer · admin roles --> API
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
  CLIENT -. Socket.io · Clerk token .-> WORKER
  CLIENT -- sign-in --> CLERK
  WORKER -- GET /api/top-events · X-API-Key --> API
  API --> SPORTSPKG
  SPORTSPKG -- HTTPS · X-API-Key · ?vendor= --> SPORTSSVC[La Neta sports service]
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

Next.js **16.4.6**, React 19, route handlers under `app/api/`. Dev and start on port **4000**. `reactStrictMode`, `poweredByHeader: false`. Depends on `@laneta/core`, `@laneta/db`, `@laneta/redis`, `@laneta/sports`, `@clerk/backend` 3.34, `svix` 2.11 (Resend webhook signatures).

### Route wrappers (`lib/auth.ts`)

Per-route wrappers on the Node runtime (not edge middleware), replacing the old `requireAuthentication` + `attachUser` + `requireRole` + `allowInternalApiKey`.

| Wrapper | Behavior |
|---|---|
| `withAuth(handler, { allowApiKey?, allowMissingUser?, allowIncomplete? })` | Verifies `Authorization: Bearer` with `@clerk/backend` `verifyToken`: locally with `CLERK_JWT_KEY` when set, else through `CLERK_SECRET_KEY`; checks `azp` against `CLERK_AUTHORIZED_PARTIES`. Loads the user through `@laneta/core/users`. 401 for no/invalid token, missing user, or `status !== ACTIVE` (deleted); 403 if banned. **Onboarding:** a user whose onboarding isn't done or who lacks a required field (`missingOnboardingFields`) gets 403 `{ error: "Onboarding incomplete", missingFields }`, unless the route sets `allowIncomplete` (only `GET`/`PATCH /api/user/me`, `POST /api/user/onboarding`, `PATCH /api/user/tracking`). Passes an `AuthContext`: `user`, `pending` (signed in, no DB row yet) or `internal` |
| `withRole(roles, handler, { allowApiKey? })` | `withAuth` + role check (403); the onboarding requirement doesn't apply (admins aren't players) |
| `withApiKey(handler)` | Internal only: timing-safe `X-API-Key` vs `INTERNAL_API_KEY` |

### CORS (`lib/cors.ts`, `proxy.ts`)

As in laneta-server: `ALLOWED_ORIGINS` (comma separated), else its default list (localhost 3000-3002 and the Railway and laneta.ai domains). Credentials allowed; methods `GET POST PUT DELETE OPTIONS PATCH`; headers `Content-Type Authorization X-API-Key X-Requested-With Accept Origin`. A preflight is answered in `proxy.ts` (204; 403 for an origin that isn't allowed) before the rate limit and isn't counted. Responses to allowed origins carry the headers, a 429 too; other origins get none, so the browser blocks them. Requests without an `Origin` (server to server, curl) are untouched.

### Rate limits (`lib/rate-limit.ts`, `proxy.ts`)

| Policy | Limit | Applied |
|---|---|---|
| `general` | 100/min per IP | Every `/api/*` route in `proxy.ts`, except `/api/webhooks/*`, `/api/health` and requests with a valid `X-API-Key` |
| `sensitive` | 10/min | `PATCH /api/user/me`, per user (`checkRateLimit` with `user:<id>`, after auth); other routes with `withRateLimit` |
| `strict` | 2/hour | Per route with `withRateLimit` |
| `comment` | 10/hour | `POST /api/comments`, per user (`user:<id>`, after auth, before validation) |

- `withRateLimit(handler, policy, { key? })` wraps any handler; `key` lets a route count by user (`user:<id>`) instead of IP. Over the limit: `429 { success: false, error, retryAfter }` with `Retry-After`; `X-RateLimit-Limit` / `-Remaining` on every counted response.
- Counted in Redis (shared by all instances) when `REDIS_URL` is set; in process otherwise, and also while Redis is down, so limits never switch off. `RATE_LIMIT_ENABLED=false` turns them off.
- **Client IP:** a request from `apps/client`'s server routes with a valid `X-Client-Proxy-Key` (timing-safe vs `CLIENT_PROXY_SECRET`) counts by the player's IP in `X-Client-IP`; without the key that header is ignored. Otherwise, in production only `X-Real-IP` (set by Railway's edge); `X-Forwarded-For` is ignored there because clients can write it. Outside production the last `X-Forwarded-For` entry is a fallback. Only values `net.isIP` accepts count; IPv4-mapped IPv6 counts as IPv4, other IPv6 by /64. Requests without a valid IP share one `ip:unknown` limit in production and aren't counted elsewhere.
- `lib/api-key.ts`: the timing-safe `X-API-Key` check, shared by `withApiKey` and the proxy.

Errors use `{ success: false, error }` (`lib/http.ts`), matching the old server so the existing frontends keep working. `lib/clerk.ts` maps Clerk users to `@laneta/core/users` inputs; the Clerk webhook reads each user's current data from Clerk (`currentClerkUser`) instead of the event payload, so delivery order doesn't matter. Every Clerk API call goes through `withClerkRetry`: up to 3 tries on 429, 5xx or a network failure (200ms, then 1s, or a 429's `Retry-After` up to 2s; longer gives up at once). An optional `deadlineMs` limits the whole call: past it, `ClerkDeadlineError` and no new try (the SDK can't cancel a request already sent); a retry starts only with at least `minTryMs` (default 1s) left.

### Routes

| Route | Access | Does | Core |
|---|---|---|---|
| `GET /api/health` | Public | `SELECT 1` through Prisma and a Redis `PING`. `200 { status: "ok", db: "ok", redis }` (`redis`: `ok` / `down` / `disabled`, never fails the check) or `503 degraded` when the DB is down | — |
| `GET /api/user/me` | Signed in, onboarding not required | The user's profile (`{ success, user }`), with `missingFields`: the required onboarding fields without a value, as `/onboarding?step=` names (`time`, `phone`, `alerts`). If the `user.created` webhook hasn't arrived yet, creates the user from Clerk data or links an existing `ACTIVE` row with the same email (409 if that email belongs to another live Clerk account); re-checks the ban after linking. When it creates the user, it sends the signup emails, waiting at most 3s for them | `users`, `email` |
| `PATCH /api/user/me` | Signed in, onboarding not required; `sensitive` limit per user | Updates any subset of name, phone (`phoneCountry`, can't be removed), time zone, language, brands, amount, minutes, alerts and email preferences in one short transaction; creates a missing preferences row with `promotions` off. A name change goes to Clerk first, through `withClerkRetry` limited to 5s, and the transaction opens only after Clerk accepts it, so no row lock or database connection is held during the Clerk call. Clerk refuses the name (400/422) → 400 with Clerk's message, nothing saved. Clerk fails → 502, nothing saved. Clerk doesn't answer in time → 502, nothing saved in the database; the name may still change through the `user.updated` webhook (retrying is safe). Clerk accepts but the database write fails (rare) → 500; the webhook syncs the name, the other fields aren't saved (retrying is safe). `phoneCountry` without `phoneNumber` is ignored; a lone unknown time zone answers 200 with nothing saved. 404 no user row, 400 `Validation failed` with `details`, 429 over the limit | `profile` |
| `PATCH /api/user/tracking` | Signed in | First-touch affiliate attribution: `clickId` and `network` written together, only while the user has neither (NULL or `''`); `area` (→ `referredBy`) only then and only while empty; one `UPDATE … CASE` on the current row. "Tracking already set" when either is set | `profile` |
| `POST /api/user/alerts/toggle` | Signed in | Flips `alerts` in one statement (creates the preferences row with alerts off) and returns the new value | `profile` |
| `GET /api/user/subscription` | Signed in | Subscription status | — |
| `POST /api/user/onboarding` | Signed in, onboarding not required | Saves the onboarding answers with a **required** E.164 phone number and marks onboarding complete, atomically. 404 no user, 400 already completed, 400 `Validation failed` with `details`. `amountToBet` optional, default 100 | `onboarding` |
| `POST /api/unsubscribe` | Public, signed link token (`UNSUBSCRIBE_SECRET`) | The link in every email's footer (via the client's `/unsubscribe` page). Body `{ uid, token }`; token = laneta-server's hex HMAC-SHA256 of the user id. Turns off `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions` (`oddsAlerts` stays, as before); creates the preferences row if missing. 400 missing / non-string fields or non-JSON body, 403 invalid token, 404 unknown or `DELETED` user, 200 `{ success: true }`, 500 on errors (incl. no secret). General rate limit applies | `email` |
| `GET /api/watchlist` | Signed in | `{ success, items, finished }`: watched selections whose event hasn't started (soonest first) and ones that started in the last 24h. Older items are deleted in the background. 404 no user | `watchlist` |
| `POST /api/watchlist` | Signed in | Watch a selection (`eventId, eventName, sportCode, selectionName, currentOdds, targetOdds?, startTime`). 201 `{ success, item }`. Max 10 per user, applied only to new selections and held under concurrency (user row locked); adding again updates odds, `eventName` and `startTime`. 400 with laneta-server's error strings | `watchlist` |
| `PATCH /api/watchlist/:eventId/:selectionName` | Signed in | Set or clear (`null`) `targetOdds`. `{ success, updated }`, 0 when not watched. The selection name is decoded once | `watchlist` |
| `DELETE /api/watchlist/:eventId/:selectionName` | Signed in | Stop watching. `{ success: true }`, also when not watched | `watchlist` |
| `GET /api/events/:eventId/comments` | Public | Active top-level comments, newest first or `sort=top` (most liked), each with its first 3 active replies; keyset cursor pages (from the cursor comment's values, so removing it between pages drops nothing), `limit` 1–50 (default 20, invalid → 20); `{ success, data: { comments, hasMore, nextCursor } }`. 400 malformed cursor | `comments` |
| `GET /api/comments/:id` | Public | One active comment with its first 5 active replies; 404 missing, removed or flagged for review. No response includes `moderationNote` | `comments` |
| `POST /api/comments` | Signed in; `comment` limit per user | Posts a comment, or a reply with `parentId` (one level deep). Content trimmed, max 500; banned-word filter (whole words or `*` prefixes; accents, look-alikes, spaced and stretched letters normalised); `eventId` max 128, event name and league cut to 200, non-string `parentId` 400; a reply takes its parent's event fields; 429 "Comment limit reached. You can post up to 10 comments per hour."; comment bans with optional expiry. The parent's `repliesCount` rises in the same transaction. 201 with the comment and its author (id, clerkId, names, image). 400 required / too long / inappropriate / reply to a reply, 403 banned, 404 parent | `comments` |
| `DELETE /api/comments/:id` | Signed in | Author, admin or superadmin marks it `removed` (replies stay); repeating is a no-op. 403 `Not authorized`, 404 missing | `comments` |
| `POST /api/comments/:id/like` | Signed in | Toggles the user's like, `{ liked }`; `likesCount` moves only by rows added or removed, so concurrent requests can't double-count. 404 missing or removed | `comments` |
| `POST /api/comments/:id/report` | Signed in | `{ reason, details? }` (spam, harassment, hate_speech, misinformation, other; details cut to 300). One per user per comment (409 after); the 3rd report flags an active comment. 400 reason, 404 missing or removed | `comments` |
| `GET /api/comments/:id/replies` | Public | Active replies, oldest first, cursor pages as above. 404 missing or removed parent | `comments` |
| `POST /api/webhooks/clerk` | Signed webhook (Svix, `CLERK_WEBHOOK_SECRET`) | `user.created` / `user.updated` / `user.deleted` keep `User` in sync, from the user Clerk has now (not the payload); a `user.updated` that finds no row creates it. Whichever event creates the row sends the signup emails (welcome + team notification), waiting at most 3s (`SIGNUP_EMAIL_WAIT_MS`) before answering; what is still sending finishes in the background. An email failure never fails the webhook. `user.deleted` is a **soft delete**: the row stays as `DELETED` with its details, onboarding is reset, the user's comments become `removed`, and everything else the user owns is deleted. Known unfixable cases answer 200; other errors 500 so Svix retries. Idempotent | `users`, `email` |
| `POST /api/webhooks/resend` | Signed webhook (Svix, `RESEND_WEBHOOK_SECRET`) | Delivery events → `EmailLog` (found by `resendMessageId`, or the `email_log_id` tag, backfilled): `sent`, `delivered`, `bounced`, `failed`, `complained` set the status (only forward), `delivered`/`opened`/`clicked` set the first `deliveredAt`/`openedAt`/`clickedAt`. A hard (`Permanent`) bounce or complaint turns off all the user's email preferences. 400 bad/missing signature, 500 unexpected error (Resend retries), 200 `{ received: true }` (+ `skipped`). Idempotent. Deliveries are deduplicated by `svix-id` in Redis (`lib/webhook-dedup.ts`: claimed as `processing` for 5 min, `done` for 24h once handled, released on a 500). A repeat of a handled delivery answers 200 `skipped: "duplicate"`; a repeat while the first attempt is still running answers 409 so Resend retries later; without Redis every delivery is handled | `email-events` |
| `GET /api/admin/hot-games?search=&sport=&page=&limit=&vendor=` | `admin` / `superadmin` role, or `X-API-Key` | The sports service's hot games, filtered, sorted by score and paged, with `metadata`, `sports`, and `scheduler`: the worker's `hot-game-alerts` status in laneta-server's `getStatus()` shape (`isActive`, `isRunning`, `lastExecution`, `schedule`) plus the service's `accumulation` info (`lib/admin-hot-games.ts`) | — |
| `POST /api/admin/hot-games/trigger` | `admin` / `superadmin` role, or `X-API-Key`; 10 per minute | Asks the worker to run `hot-game-alerts` now (`lib/hot-game-alert-trigger.ts` → `requestCronRun`, Redis channel `worker:cron:run`) and answers at once: 409 when the worker's status says it is running, **503** when no worker can take it (none running, it doesn't run the job because `API_URL` is unset there, or no Redis), else 200 and `hot_games.trigger` in `AuditLog` | `AuditLog` |
| `GET /api/top-events?vendor=&days=&timezone=&odds=&ai=` | Public | Upcoming events for the vendor's priority leagues plus AI-picked hot games (neutral format). `days` clamped to 1-7; unknown `timezone` 400, any spelling of a zone read as its canonical one; 20 a minute per IP | — (`@laneta/sports`) |
| `POST /api/top-events/populate?vendor=` | `admin` / `superadmin` role, or `X-API-Key`; 10 a minute | Runs the hot-game accumulation now and answers when it has finished (`scheduler`, `hotGamesCount`, `_accumulation`); 409 while a run is going; 501 for a vendor whose provider can't. laneta-server only rate-limited it | — (`@laneta/sports`) |
| `GET /api/sports/event/:eventId/markets?vendor=&search=` | Public | An event's markets (neutral format) | — (`@laneta/sports`) |
| `GET /api/sports/list`, `/:sportCode`, `/:sportCode/:leagueId`, `/market-types/:sportCode` (alias `/odds-types/:sportCode`), `/match-markets/:sportCode?marketType=`, `/event/:eventId/odds?marketType=` | Public | The vendor's raw feed. 404 for an unknown sport, league, event or market type; 200 with `SBClass: []` for a sport with no events; 501 if the provider has no raw feed | — (`@laneta/sports`) |

Sports routes (`lib/sports.ts`): `?vendor=` is optional and case-insensitive (default `SPORTS_DEFAULT_VENDOR`, else the first configured vendor; unknown 400). `?mktSort=` still works as the old name of `?marketType=`. Path and query values are validated before they reach upstream URLs. Upstream 401/403 → 502; 429, timeout or unreachable → 503 with `Retry-After`; missing config → 503. With `REDIS_URL` set, answers are cached with laneta-server's rules (see `@laneta/sports`); events for a sport or league come back soonest first.

| `GET /api/admin/users` | admin, superadmin, API key | Active users with laneta-server's filters (search, role, signupMethod, subscription, isBanned, onboardingCompleted, hasReferrer, created and last-signed-in ranges), sort, paging (limit 1–100), `?format=csv` of the page | `admin` |
| `GET /api/admin/users/:id` | admin+ | Profile, preferences, subscription, 20 latest email logs, up to 100 watchlist items, referral code, points (number), `referredByUser`, the 100 newest `referredUsers` (by `referredBy`); `segment` (active/cooling/dead). 404 for deleted users | `admin` |
| `PATCH /api/admin/users/:id/role` | superadmin | `{ role }`; not your own (except to superadmin); **the last superadmin can't be demoted** (serialized with an advisory lock). Sensitive rate limit (10 a minute per admin, shared with delete, in its own `admin:<id>` bucket apart from the admin's `PATCH /api/user/me`; API key not counted) | `admin` |
| `PATCH /api/admin/users/:id/ban` | admin+ | `{ isBanned }`; not yourself; admins can't be banned but can be unbanned. Applies on the user's next request (403 in `withAuth`) | `admin` |
| `PATCH /api/admin/users/:id/preferences` | admin+ | Boolean `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions`; creates a missing preferences row | `admin` |
| `DELETE /api/admin/users/:id` | superadmin | Not yourself or admins. Clerk `users.deleteUser` with `withClerkRetry` (404 = done, other errors → 502), then the same **soft delete** as `user.deleted`. Sensitive rate limit (10 a minute per admin, shared with role changes, `admin:<id>` bucket) | `admin`, `users` |
| `GET /api/admin/stats` | admin+ | totals, new users 7/30 days, onboarding, alerts, by role, by subscription, 10 newest; `onlineUsers` from presence in Redis | `admin` |
| `GET /api/admin/audit-log` | admin+ | Filters, paging, `?format=csv`; rows without an admin (API key) show an "Internal" stand-in. CSV exports (here and users) prefix text starting with `=`, `+`, `-`, `@`, tab or CR with `'`, so spreadsheets don't run it as a formula | `admin` |
| `GET /api/admin/search` | admin+ | `?q=` (2+ characters): 5 newest active users by email or name | `admin` |

Admin routes keep laneta-server's response style: plain objects (`{ success: true }` only for ban and delete) and its error strings. Every admin change writes an `AuditLog` row (admin id or null for the API key, action, target, details, client IP from `X-Real-IP`, set by Railway's edge; `X-Forwarded-For`, whose first entries the client writes, is only a non-production fallback, last entry) in the same transaction (`lib/admin.ts` builds the actor; `adminAuditWriter(req, adminId)` is the same writer for the rewards and Tremendous admin routes, wired once they are on `main`; `withAdminRateLimit` applies the sensitive limit under `admin:<id>`, so it never shares a bucket with the same person's `user:<id>` player limits).

### Admin: email, templates, engagement segments, moderation, ops (added on `admin-core`, 2026-12-10)

All use `withRole(["admin","superadmin"], …, { allowApiKey: true })` (system health: superadmin); changes use `withAdminRateLimit` and write their `AuditLog` row in the change's transaction.

| Routes | Core module | Notes |
|---|---|---|
| `POST /email/suppress`, `POST /email/test`, `GET /email/stats`, `GET /email/logs` (CSV) | `admin` (`engagement.ts`, `email-ops.ts`) | Engagement segment (active/cooling/dead) from `EmailLog`, active users only. Test send: `welcome`, `admin_notification` |
| `GET/PUT/DELETE /email-templates/:type`, `GET /email-templates`, `POST /email-templates/:type/reset` | `email-templates` | Overrides cached in-process + Redis `email_template:<type>`, cleared after commit |
| `GET /segments`, `GET /segments/:segment` | `admin` (`engagement.ts`) | Engagement counts, and one engagement segment's users (`active`/`cooling`/`dead`, else 400). Saved segments and campaigns are on `campaign` (#71) |
| `/comments/{all,reports,flagged,stats}`, `PATCH /comments/:id/status`, `POST/DELETE /comments/ban`, `/banned-words` | `comments-admin` | Prisma direct; the status change keeps the parent's `repliesCount` right (a reply removed or restored moves it by one); banned-word changes clear both this cache and the comment filter's (`@laneta/core/comments`) |
| `/watchlist/{stats,items}`, `/notifications/{online-users,broadcast}`, `/system/health` | `admin-ops` | `RealtimeAdminGateway`, default `realtimeAdminGateway` on `@laneta/core/realtime` (presence, `notification` to everyone); health: BullMQ email queue counts; `scheduler` in laneta-server's shape (`topEvents` = `hot-game-alerts`, `digest` = the suppression job, plus `jobs` and `queues`) from the status the worker publishes (`readWorkerStatus`), `available: false` without one. `watchlist/stats` `scheduler` = the `odds-watchlist` job, same source |

**`audit:action`:** `recordAdminAction` announces each AuditLog row to the admin room (`{ id, action, targetType, targetId, adminId, createdAt }`). `withRole` runs every handler inside `withAuditEvents` (AsyncLocalStorage), so the events go out after the handler returns (its transactions committed) and only for a 2xx response; outside a request they go out right away. Hot games list each game with laneta-server's field names too (`event_id`, `league_name`, `sport_code`, `event_start_time`).

Deferred: campaigns and saved segments (with their delivery) to `campaign` (#71).


Deferred to later features: the testimonial email (24h after signup; will use Resend `scheduledAt`, QStash is not used), campaign counters and admin socket events on email events, PostHog events (`user_logged_in`, `onboarding_completed`, `user_profile_updated`, `alerts_toggled`, `affiliate_tracking_saved`), the organic affiliate click fallback, referral processing, the `user:created` admin socket event, watchlist PostHog events (`watchlist_item_added`, `watchlist_item_removed`, `watchlist_target_odds_updated`), the odds watchlist scheduler and its emails (moves to `apps/worker`). Comments: the moderation queue and the `comment:*` socket events are wired (worker #34); `awardPoints` (rewards writer) and the PostHog comment events are no-ops in `apps/api/lib/comment-effects.ts` until those are wired; admin comment moderation is not ported.

## apps/client

The player web app, copied from `laneta-client-main` and upgraded. Next.js **16.4.6** (App Router, Turbopack build), React **19.3.1**, `@clerk/nextjs` **7.15.0** (Clerk refuses sign-in from the old Core 2 SDK), Tailwind 3, `socket.io-client` 4.8, `posthog-js`. Port **3000**. `lint` is `tsc --noEmit`, tests are Vitest (`src/**/*.test.ts`).

- **Talks to the server only over HTTP and Socket.io.** No database or Redis access. Pages and the browser call `apps/api` at `NEXT_PUBLIC_CALIENTE_API_URL`; some calls go through the client's own route handlers in `src/app/api/*` (user, onboarding, tracking, alerts, subscription, rewards, sports, top events), which forward the user's Clerk token.
- **Sign-in:** Clerk components on `/sign-in` and `/sign-up`; `src/proxy.ts` (`clerkMiddleware`) protects every route except those in `src/lib/public-routes.ts`: `/`, sign-in/up, `/onboarding`, `/unsubscribe`, `/privacy-policy`, `/terms-of-use`, `/comment/*`, `/api/top-events`, `/api/submit-offer`. The OG image route `/api/og/comment/:id` is therefore behind sign-in, as in the old client.
- **Live notifications:** `src/contexts/SocketContext.tsx` connects to `NEXT_PUBLIC_SOCKET_URL`, or to the API URL when it isn't set (on GCP the load balancer routes `/socket.io` to the worker), with the Clerk token in `auth.token`, given as a function (`buildSocketAuth`, `src/lib/socket-auth.ts`): socket.io calls it on every connection attempt, including automatic reconnects, so each one sends a fresh token and a reconnect after the token expired is not refused. socket.io never retries a connection the worker refused (e.g. no token because `getToken()` failed), so `retryRefusedConnections` (same file) reconnects it after 1s, 2s, 4s … up to 30s, until it connects or the user signs out. Listens for `notification`, `rewards:points_earned` and the comment events.
- **Notification storage:** the notification list is kept per user in `localStorage` under `laneta_notifications:<clerkId>` (`src/lib/notification-storage.ts`, at most 50). The provider records whose list it holds, shows an empty list for a signed-out or different user, and loads the new user's list on sign-in or user change, so one user's notifications are never shown to or saved under another. The shared key of older builds (`laneta_notifications`) is deleted on load.
- **Affiliate attribution** (`src/lib/tracking-params.ts`): `var1` (network), `var2` (click id) and `area` (referral code) from an inbound link are kept as first-party cookies `laneta_var1|var2|area` for 1 year (`Path=/`, `SameSite=Lax`), set by `src/proxy.ts` on the request that carries them (before any redirect) and by `useQueryParams` in the browser, which also keeps them in `localStorage`. `/` redirects to `/sign-in` with these params kept. **First click wins** (`resolveTracking`): once a partner (`var1`/`var2`) is stored, a later link changes nothing, `var1` + `var2` are kept as one set (never mixed from two links), and `area` fills only while empty. `useQueryParams` and `CaptureRefCode` (sign-in/up) apply the rule and write the result to both localStorage and the cookies; the proxy writes only what the rule adds to the request's cookies. Reads (`useTrackingParams` for outbound affiliate links, `UserContext` for `PATCH /api/user/tracking` after sign-in) take the partner from localStorage when it holds one, else from the cookies.
- **Analytics:** PostHog in the browser only, through the `/ingest` rewrite to PostHog EU.
- **Onboarding:** `/onboarding?step=budget|accounts|time|phone|alerts` (`src/lib/onboarding.ts`); the URL follows Next, Back and the step bar, an unknown step opens the first one, and a step can't be opened before an invalid amount or phone number. Modes: a new user goes through all 5 steps (`POST /api/user/onboarding`); an onboarded user missing one required field sees only that step and returns to `next` (same-site paths only); missing two or more, the full flow prefilled with earlier answers; both save with `PATCH /api/user/me`.
- **Onboarding guard** (`src/contexts/UserContext.tsx`): a signed-in user missing required fields (`missingFields` from `/me`) is redirected by `onboardingRedirect`, except on sign-in/up, `/onboarding`, `/privacy-policy`, `/terms-of-use`, `/unsubscribe`. Protected pages render nothing while `/me` first loads and a retry screen when it fails. `/me` is fetched on sign-in and on `refetch()`, not per navigation (the redirect runs from the loaded user). Passing failures (429, 5xx, network) are retried 3 times (1/2/4 s, or `Retry-After` up to 10 s; `src/lib/user-retry.ts`) before the retry screen; a failed refetch keeps a user already loaded. While signed in, `window.fetch` is wrapped so a 403 "Onboarding incomplete" from any call redirects to the right step.
- **Onboarding phone:** its own step, before alerts. `src/lib/phone.ts` checks it with `libphonenumber-js` 1.13.17 (`max`, the API's version) and sends E.164 plus `phoneCountry`. Country picker `src/components/molecules/CountryPhonePicker.tsx`: 68 countries by region (all of South America), SVG flags from `country-flag-icons` (only those 68 imported, `CountryFlag.tsx`), ISO alpha-3 codes, search by code, Spanish name or dial code; a number typed with `+` selects its country.
- **Sports data:** top events and event markets come in the sports service's format (`GET /api/top-events`, `GET /api/sports/event/:id/markets`); `src/lib/sports-format.ts` turns them into the dashboard's `Event` and the event page's market shapes (selection `id` = `bet_ref` for the bet slip link). The other sports routes still answer in the raw feed shape, which the sport pages read as before.
- **Rewards without the rewards API:** `RewardsAvailabilityProvider` (`src/contexts/RewardsAvailabilityContext.tsx`) makes one `GET /api/rewards/progress` per session (an "unavailable" answer is remembered 5 minutes in `sessionStorage`). While it fails, `/rewards`, the header pill and the dashboard banner use laneta-server's seed copy (`src/lib/rewards-fallback.ts`: 5 stations, 8 missions, 0 points); links stay clickable; only the write actions are disabled (station claim, social follow, Telegram join, feedback submit) and the saved referral code waits. Once the API answers, the real data is used.
- **Known gaps with `apps/api`:** `/api/rewards/*` doesn't exist until rewards is on `main` (#63, #64). Details in [old-client-compatibility.md](../old-client-compatibility.md).
- **Local run:** `pnpm dev` with `apps/api` and `apps/worker`, see [local-dev.md](../local-dev.md).

## apps/admin

The admin back office, copied from `laneta-admin-main` and upgraded. Next.js **16.4.6**, React **19.3.1**, `@clerk/nextjs` **7.15.0**, Tailwind 3 with shadcn/Radix, `@tanstack/react-query` 5, axios, Recharts, Monaco, `socket.io-client` 4.8. Port **3001**. `lint` is `tsc --noEmit`, tests are Vitest (`src/**/*.test.ts`).

- **Talks to the server only over HTTP and Socket.io.** The browser calls `apps/api` at `NEXT_PUBLIC_API_URL` (`src/lib/api.ts`) with the admin's Clerk token as `Bearer`; no route handlers of its own. Failed calls show the API's own message in the toast for a 4xx, a wait hint for a 429, or the reason a feature is off, else a fallback (`errorMessage` in `src/lib/http-errors.ts`; a 5xx body is never shown).
- **Sign-in and access:** `src/proxy.ts` (`clerkMiddleware`) protects everything except `/sign-in`; the dashboard layout checks admin access with `GET /api/admin/stats` (`src/hooks/useAdminVerify.ts`): 401/403 → "Access Denied", any other failure (API down, network, 429, 5xx) → "Can't reach the API" with a retry. System Health is superadmin only in the API; a plain admin sees a message saying so. `afterSignOutUrl` is set on `ClerkProvider` (Clerk 7).
- **Features without an API** (`src/lib/features.ts`): every admin feature lists the `/api/admin/*` routes it calls. Off on this branch: campaigns (#71), rewards (#64), Tremendous (#63), stats trends (daily stats removed), reports and support tickets (models removed in #18), and the promotion/broadcast/re-engagement emails (no routes). They stay visible and open: the sidebar and command palette entries (`FeatureLink navigable`) look like any other and lead to the page, while other links (`FeatureLink`) and buttons (`FeatureButton`) are disabled with the reason as a tooltip. Their pages and sections (`FeatureArea`, through route layouts for `/campaigns`, `/rewards`, `/reports`, `/support`; `/campaigns/templates`, the system email templates, is gated on its own feature and works, with its own sidebar and command palette link) render under a reason line, `inert`, with a disabled fieldset and a query client that never fetches. An axios interceptor refuses their URLs before any request. `features.test.ts` checks the list against `apps/api/app/api/admin` (an enabled feature must have all its routes; a disabled one whose routes all exist fails, as a reminder to turn it on).
- **Live updates:** `src/lib/socket.ts` connects to `NEXT_PUBLIC_SOCKET_URL`, else the API URL, opens only once the access check passed (`useAdminSocket(enabled)`), asks Clerk for a fresh token on every connection attempt (`auth` callback), retries refused connections (1, 2, 5, 10, then 30 s), and joins `join:admin`. `src/hooks/useAdminSocket.ts` refetches on `audit:action`, `user:created`, email, hot-games, watchlist and segment events (and on the campaign, Tremendous, report and support events, which nothing sends yet).
- **Local run:** `apps/admin/.env.example`; the API allows `http://localhost:3001` by default and the worker allows any origin locally.

## apps/worker

Plain Node + TypeScript (run with `tsx`; `build` is a type check). Port **4100** (`PORT`). Always-on, one replica for now. Depends on `@laneta/core`, `@laneta/db`, `@laneta/redis`, `@laneta/types`, `@clerk/backend`, `socket.io` 4.8, `@socket.io/redis-adapter`, `node-cron` **4.6.0**, `bullmq` **5.81.6** (pins `ioredis` 5.11.1, the repo's only copy). Replaces `services/socketService.js` of the old server, the start/stop plumbing of its schedulers and queue workers, its email worker, and the alert half of `topEventsScheduler`; the other jobs are not here yet.

- **Redis connections** (`src/index.ts`): a blocking `@laneta/redis` client (`{ blocking: true }`) for the Socket.io adapter and presence (duplicated for pub/sub), one blocking client per BullMQ consumer, and the shared fail-fast client for cron locks and `@laneta/core/realtime`.
- **Admin bridge** (`src/status-publisher.ts`, `src/trigger-listener.ts`): the admin API can't read the schedulers in-process as laneta-server did, so the worker writes `cron.status()` and the queue status to Redis key `worker:status` every 15 s (60 s expiry, deleted on shutdown: a dead worker shows as unavailable) and subscribes to `worker:cron:run` on a connection of its own. A request for a job in `MANUAL_JOBS` (`hot-game-alerts` only) that this worker runs goes through `cron.runNow(name, "manual")`, with the runner's usual guards and lock; the status is republished when the run starts and ends. Contract and readers in `@laneta/core/admin-ops` (`worker-status.ts`).
- **Local env** (`src/env.ts`, `src/load-env.ts`, the first import of `src/index.ts`): loads `apps/worker/.env.local` with `process.loadEnvFile` outside production and tests; values already in the environment win. In production the variables come from the service.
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
| `odds-watchlist.ts` | `oddsWatchlistJob(deps?)`: cron `*/30 * * * *` (every 30 minutes, Mexico City, laneta-server's), not on start. `fetchEventOdds`: `GET <API_URL>/api/sports/event/<id>/odds?marketType=` with `x-api-key: INTERNAL_API_KEY`, 30 s timeout; a 404 throws `OddsEventNotFoundError` (the event left the feed), any other failure an error naming the URL and status. Runs `checkOddsWatchlist` (`@laneta/core/odds-watchlist`) with: `fetchOdds` above (it counts failed and gone events), `notify` = `isUserOnline` (Redis presence) + `emitToUser(clerkId, "notification", …)`, `sendEmail` = `sendOddsMovementEmail` on the email queue behind the email limit (`odds-email-gate.ts`: at most one email per user per `ODDS_EMAIL_MIN_HOURS`, default 3; the moves held back are combined into the next email, from the price in the user's last email to the newest; moves that net out below the threshold aren't emailed; keys `odds-watchlist:email-sent:<userId>` and `odds-watchlist:pending:<userId>` in Redis, in process without `REDIS_URL`; none at all with `ODDS_MOVEMENT_EMAILS=off`). Then `emitToAdmins("watchlist:updated", { eventsChecked, selectionsWatched, notificationsSent, duration })` when something was watched; a run where every checkable event failed throws, so `/health` shows it |
| `digest.ts` | `digestJob(deps)`: cron `0 9 * * 1` (Monday 09:00 Mexico City), laneta-server's weekly suppression: `suppressDeadUsers`, `suppressConsecutiveUnopenedUsers(5)`, `checkDeliverabilityRates` (`@laneta/core/admin`, `SYSTEM_ACTOR`) |
| `registry.ts` | `buildCronJobs(env)` / `cronJobs` (`digestJob` always; `hotGameAlertsJob()` and `oddsWatchlistJob()` only when `API_URL` is set, otherwise logged and skipped) and `queueConsumers` (`emailConsumer()`, `moderationConsumer()`). The branch that ports a functionality adds its job here |

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`, `resend` 6.42. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, `missingOnboardingFields` / `isOnboardingComplete` (all required steps before onboarding; after it, `phone` without a phone number, `time` + `alerts` without a preferences row), defaults, `EmailInUseError`. Internal: field rules shared by onboarding and profile (phone normalisation against `phoneCountry`, time zone, amount, minutes, email preferences, brand list) |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding` |
| `@laneta/core/profile` | `validateProfileUpdate`, `updateProfile` (one transaction, database writes only), `clerkNameUpdate`, `validateTracking`, `saveTracking`, `toggleAlerts` |
| `@laneta/core/admin` | Admin users (`listUsers`, `usersCsv`, `getUserDetail`, `changeUserRole`, `setUserBan`, `overrideUserPreferences`, `checkUserDelete`, `softDeleteUser`, `searchUsers`), `getAdminStats`, `listAuditLog` / `auditLogCsv`; audit rows written in the change's transaction. Active users only |
| `@laneta/core/email` | `sendSignupEmails` (never throws; optional `waitMs` cutoff, later emails reported `"pending"`), `sendWelcomeEmail` (writes `EmailLog` queued → sent / failed, only while the row is still `queued`, so a status the Resend webhook recorded first is kept; retries network, timeout, 5xx and rate-limit failures: 3 attempts of 5s max, ~1s/~3s backoff, same row and idempotency key), `SIGNUP_EMAIL_WAIT_MS`, `DEFAULT_RETRY`, `sendNewUserAdminNotification` (one attempt, 5s max), `EmailSender` (Resend by default, replaceable in tests; `sendBatch` for Resend's batch API; failures carry `retryable` and Resend's `statusCode`), `EmailSendError`, `EmailConfigError`, `unsubscribeUser` (token check, `ACTIVE` users only, upserts preferences; `invalid_token` / `not_found` / `unsubscribed`), `UNSUBSCRIBE_PREFERENCES`. Internal: laneta-server's templates and layout, `EmailTemplate` subject overrides, HMAC unsubscribe tokens (same as laneta-server). Idempotency keys `welcome:<userId>`, `admin_new_user:<userId>` |
| `@laneta/core/email-events` | `applyResendEmailEvent` (zod-checked payload → `applied` / `skipped` / `ignored`; conditional writes, safe to repeat) |
| `@laneta/core/email-queue` | BullMQ `email` queue (laneta-server `emailQueue.js` / `emailWorker.js`). Producer: `enqueueEmail(job, opts?)`, `enqueueEmailBulk(jobs)` on the shared `@laneta/redis` client, job `send-email`, defaults 3 attempts, exponential backoff from 5 s, completed kept 7 days, failed 30; without `REDIS_URL` the job is processed right away (failures returned, not thrown); Redis set but unreachable for 3 s → `EmailQueueUnavailableError`. `setEmailQueue`, `createEmailQueue`, `closeEmailQueue`. Job data: one email `{ emailLogId, to, subject, html, headers?, tags?, campaignId? }` (the caller creates the `queued` EmailLog and renders the HTML) or `{ batch: [...] }`. `processEmailJob(data, deps)`: idempotency key `email:<emailLogId>` (batch: sorted ids, SHA-256 above 256 chars); one Resend batch call, falling back to one call per email; `EmailLog` writes only while the row is `queued` (a webhook status is never moved back; a webhook that got there first keeps its status and gets the id and `sentAt` filled in); a retryable failure with attempts left records only `errorMessage`, the last attempt or a non-retryable error sets `failed` (`UnrecoverableError`, no retry); a 429 rate limit throws `EmailRateLimitedError` (60 s); `onCampaignResult` hook once per outcome (TODO until campaigns). No producer calls it yet |
| `@laneta/core/hot-games` | Hot-game alerts (laneta-server `topEventsScheduler` alert half, `sendHotGameAlertBurst`). `runHotGameAlerts({ games, store, startup?, send? })`: a startup run with nothing recorded records the listed games without emailing (`seeded`), a startup run after that does nothing (`skipped`), any other run (also the first, if the startup run never recorded) uses `selectNewHotGames` (not alerted, 3-7 UTC calendar days out, top 10 by `excitement_score`), records them, then sends (`alerted`). `redisAlertedGamesStore(redis, vendor)`: sorted set `hot-games:alerted:<vendor>` (id → start time, pruned a day after start) and marker `hot-games:alerted:<vendor>:seeded`; `memoryAlertedGamesStore()` for tests. `sendHotGameAlertBurst(games, deps)`: `ACTIVE` users with `alerts` + `sportsAlerts`, not in the `dead` engagement segment (laneta-server's burst exclusion; `segmentWhere("dead", now, { sentEmailsOnly: true })`: queued and failed emails don't count), subject via `resolveSubject("hot_game_alert")` ("Alerta: <name>" / "<n> Juegos Calientes"), one `queued` `EmailLog` each (`createMany`), `enqueueEmail({ batch })` per 100 with unsubscribe headers; rows of batches that can't be queued are marked `failed`. `hotGameAlertContent` (laneta-server's template; shared helpers `ctaButtonHero`, `confidenceBar` in `email/html.ts`) |
| `@laneta/core/odds-watchlist` | Watchlist odds-movement alerts (laneta-server `oddsWatchlistScheduler`, `sendOddsMovementEmail`). `checkOddsWatchlist(deps)`: watched games not started (5000 at most, `ACTIVE` users); per event, 3 at a time, `fetchOdds(eventId, marketType)` (market type by sport, MRES by default), a snapshot stored, compared with the previous one; notifies when a price moves by 0.15 or more (absolute decimal odds, with float tolerance) or crosses the user's target (the target message wins), unless `oddsAlerts` is off; offline users get one email with all their movements (`sendEmail`); snapshots over 24 h and watched games over 24 h past their start are deleted. `notify`, `fetchOdds` and `sendEmail` are injected; the `odds-watchlist` job in `apps/worker` supplies them (presence and socket, the email queue behind a per-user limit). `extractSelections(body, marketType?)` reads the raw feed shape and takes the first market whose `mkt_sort` is the asked type (the sports service returns every market of the event whatever type is asked: 293 for a football match), else the first market with prices. `sendOddsMovementEmail(user, movements, { enqueue })`: `resolveSubject("odds_movement_alert")`, a `queued` `EmailLog`, one queued email with unsubscribe headers (row `failed` if queuing throws); `oddsMovementAlertContent`, `oddsToAmount` (what a $1,000 stake returns) |
| `@laneta/core/comments` | `validateCreateComment`, `validateReport`, `parsePageQuery`, `parseSort`, `isCommentId`; `listEventComments`, `getComment`, `listReplies`, `createComment` (`banned` / `parent_not_found` / `reply_to_reply` / `filtered`), `deleteComment`, `toggleLike`, `reportComment` (the four writes take optional `CommentEffects` and call them after success, fire-and-forget); `moderateComment` (flags a toxic active comment, fails open), `createOpenAiClassifier` (gpt-4o-mini over fetch, up to 2 retries on 408/409/429/5xx/network errors as the openai SDK did; null without `OPENAI_API_KEY`), `COMMENT_MODERATION_*` queue settings, `queueCommentModeration` (BullMQ `comment-moderation` producer; moderates in-process without Redis or when it is unreachable); `CommentEffects`, `noopCommentEffects`, `commentRoom`, socket and PostHog event types. Internal: banned-word filter compiled into one regex, cached 5 minutes per process; keyset pagination |
| `@laneta/core/watchlist` | `validateAddToWatchlist`, `validateTargetOdds` (zod), `getWatchlist`, `deleteWatchlistItems`, `addToWatchlist` (locked transaction, `MAX_WATCHLIST_ITEMS` 10), `updateTargetOdds`, `removeFromWatchlist` |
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

### @laneta/sports

No runtime dependencies. Exports from `.`: the `SportsProvider` contract (required `topEvents` and `eventMarkets` in a neutral format, optional raw `feed`), `createSportsRegistry` and `parseVendors` (configured vendor ids → providers, each built once), `SportsError`, `SportsConfigError`, and the first provider, the La Neta sports service (`createSportsServiceClient`, `createSportsServiceProvider`: `X-API-Key` and `?vendor=` on every call, 15 s timeout, 60 s for top events; sport and league events sorted soonest first). No vendor names in code.

**Odds-feed provider and top-events pipeline** (`odds-feed/`, `top-events/`; one runtime dependency, `xml2js`). For vendors in `SPORTS_FEED_VENDORS` the provider reads the XML odds feed itself, as laneta-server did, instead of the sports service: `createOddsFeedClient` (`GET <SPORTS_FEED_URL>/odds_feed?key=<operation>`, 10 s, XML to JSON with laneta-server's parser options), `createOddsFeed` (the six raw-feed routes; unknown sport, league or event is a 404, a real sport with no events an empty sport), `createOddsFeedProvider` (`topEvents`, `eventMarkets`, `populate`). The pipeline is laneta-server's `services/topEvents/*` with the feed, the model and the store injected: priority leagues and per-sport market types, `extractUpcomingEvents` (window, priority, women's filter), `rankHotGames` (model call injected; `createChatCompleter` for an OpenAI-style API, default "sonar-pro", 60 s; any failure falls back to the first events), `enrichHotGamesWithOdds` (3 at a time), `createTopEventsPipeline` (`fetchTopEvents`, `refreshEventIds`, accumulated games in `<prefix>hot-games:accumulated` for 7 days, `runAccumulation`: 3-7 days ahead, 10 picks a run, `buildTopEventsResponse`) and `createTopEventsRunner` (one run at a time, last result). The cron (`ACCUMULATION_CRON`: Monday and Thursday 09:00 Mexico City) is for `apps/worker`. Top events and event markets from this provider are answered in the sports service's format (`neutral.ts`: events `id, name, league, sport, start_time, league_key, region, priority, is_womens`; hot games with `odds_available` and `markets`; markets `id, type, name, group, order, line, selections[{ id, name, odds, team_id }]`; `leaguesFailed` is a count; `byLeague` labels name the sport), checked by `topEventsProblems` / `eventMarketsProblems` against real service responses kept as fixtures in `odds-feed/__fixtures__`. laneta-server's own names (`event_id`, `league_name`, `sport_code`, `event_start_time`) are not in the output. Not in the feed, so derived or null: `region`, `team_id` and `is_live` (best effort), `teams` (split from the event name), `league_key` (slug of the league name), market `order`/`line`. Outgoing calls: the feed client retries a network error, 429, 502, 503 or 504 twice (300 ms, 600 ms, or the feed's `Retry-After` up to 3 s; never a timeout, 400, 403, 404 or 500); a 429 that doesn't clear is our 503 with `Retry-After`. The model call retries once (1 s, `Retry-After` up to 10 s) before ranking falls back to the first events. League feeds run 4 at a time, odds 3.

`withSportsCache(provider, { vendor, store })` caches with laneta-server's rules; `apps/api/lib/sports.ts` uses it with `RedisCache` when `REDIS_URL` is set (no cache otherwise). The store is any object with `getJson` / `setJson` / `ttl`.

| Operation | Cached | TTL | Key |
|---|---|---|---|
| events for a sport / league, event odds | yes; answer gets `cache: { cached, ttl, ttlMinutes, ttlSeconds }` | 180 s | `sports:<vendor>:<operation>:<base64 of sorted params>` |
| event markets | yes, without `search`; the 2+ character name filter runs on every answer | 180 s | same |
| top events | the whole answer, returned as stored; one provider call per key at a time, other requests wait for it (per process) | 900 s | `top-events-response:<vendor>:days:<d>:odds:<bool>:ai:<bool>:tz:<tz>` (the zone in its canonical spelling, so every spelling shares one entry) (`ai` is in the key so an answer without hot games isn't served to a request that wants them) |
| sports list, market types, match markets | no | — | — |

Writes are fire and forget; errors are never cached.

### @laneta/db

- Prisma **7.10.1**, generator `prisma-client` → `src/generated/prisma`, preview feature `partialIndexes`, provider `postgresql`.
- `src/client.ts`: `PrismaPg` adapter; one client reused across Next.js hot reloads; the exported `prisma` is a lazy proxy, so importing during a build without `DATABASE_URL` doesn't throw. `createPrismaClient()` for explicit clients.
- Exports: `.`, `./testing` (test-DB helpers for other workspaces), `./testing/global-setup`.
- Scripts: `db:generate`, `db:migrate`, `db:deploy`, `db:seed` (subscription rows and 422 banned words, `prisma/seed.ts`; adds missing rows, leaves existing ones alone except retired banned words, which it turns off), `db:studio`.
- **32 models, 25 enums, 33 migrations.** The first 23 are the old server's migrations, unchanged; then:

| Migration | Change |
|---|---|
| `20260922090000_add_user_clickid_index` | Index on `User.clickId` |
| `20261210100000_remove_email_log_recipient` | Drops `EmailLog.recipient`: the log no longer stores the address (the row has `userId`; the address lives on `User`) |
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
| Redis | In use when `REDIS_URL` is set: `@laneta/redis` (API rate limits, cache incl. sports answers `sports:*` and `top-events-response:*`, Resend webhook dedup `webhook:svix:<id>`; optional, the API works without it), the worker and `@laneta/core/realtime` (Socket.io adapter and pub/sub, presence `presence:sockets`, cron locks `lock:cron:<name>`, BullMQ queues under `bull:<queue>:*`, alerted hot games `hot-games:alerted:<vendor>` and `:seeded`, the worker's job status `worker:status` and manual-run channel `worker:cron:run`; required by the worker) | `@laneta/redis`, `apps/worker`, `@laneta/core` |

## External services

| Service | Status | Used for |
|---|---|---|
| Clerk | In use | Token verification, users API, `user.*` webhooks |
| Resend | In use (`@laneta/core/email`, `@laneta/core/email-queue`, `/api/webhooks/resend`) | Welcome email and new-signup notification; queued emails from the worker (single and batch API); delivery events update `EmailLog` |
| QStash | **Not used** | laneta-server used it only to delay the testimonial email; Resend `scheduledAt` replaces it |
| La Neta sports service | In use | `/api/sports/*` and `/api/top-events`, through `@laneta/sports` |
| Odds feed (direct), model API for hot-game ranking | Optional, for vendors in `SPORTS_FEED_VENDORS` | `@laneta/sports` odds-feed provider; ranking with `PERPLEXITY_API_KEY` when set |
| PostHog | In use in the browser (`apps/client`, `posthog-js`, through `/ingest`) | Page and click events. Server-side events not yet |
| Sportsbooks (direct), Tremendous, Genius, Chatbase, OpenAI, Perplexity, Telegram, Sentry | Not yet | — |

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | api, db | PostgreSQL |
| `TEST_DATABASE_URL` | db (tests) | Test database; name must contain `test` |
| `CLERK_SECRET_KEY` | api, worker, client, admin | Clerk API; token verification when no JWT key |
| `CLERK_JWT_KEY` | api, worker | Optional: verify session tokens locally |
| `CLERK_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/clerk` |
| `CLERK_AUTHORIZED_PARTIES` | api, worker | Allowed `azp` origins, comma-separated |
| `ALLOWED_ORIGINS` | api | Browser origins allowed by CORS, comma separated; optional (laneta-server's default list) |
| `CLIENT_PROXY_SECRET` | api, client (server-side only) | Same value on both. The client's `/api/*` server routes send it (`X-Client-Proxy-Key`) with the player's IP (`X-Client-IP`, from `X-Real-IP`; `src/lib/api-proxy.ts`), and the API rate-limits by that IP. Unset: the API counts the client server's address, one limit for all players |
| `INTERNAL_API_KEY` | api, worker | `X-API-Key` for internal callers; also skips the general rate limit. The worker sends it to `/api/top-events` and `/api/sports/event/:id/odds` |
| `API_URL` | worker | The API's (internal) base URL, for `GET /api/top-events` and `GET /api/sports/event/:id/odds`; without it the hot-game alert and odds watchlist jobs aren't scheduled |
| `ODDS_MOVEMENT_EMAILS` | worker | `on` (default) or `off`: the odds email to offline users. Off: none is sent or kept; online users still get the live event. Another value fails the odds job run |
| `ODDS_EMAIL_MIN_HOURS` | worker | At most one odds email per user this often, default `3`, decimals allowed. A value that isn't a number above 0 fails the odds job run |
| `RESEND_API_KEY` | api, worker | Resend; without it signup emails and queued emails fail and are logged |
| `UNSUBSCRIBE_SECRET` | api, worker | Signs and checks unsubscribe links; required for user emails and `POST /api/unsubscribe` (no fallback). Must be laneta-server's value so old links keep working |
| `ADMIN_NOTIFY_EMAILS` | api | New-signup notification recipients, comma-separated; empty: not sent |
| `ALERT_EMAILS` | worker | Recipients of the weekly deliverability alert (bounce >= 3% or complaint >= 0.05% over 7 days), comma-separated; empty: not sent, only logged and the digest run fails. Replaces laneta-server's `ERROR_RECIPIENTS` for this alert |
| `EMAIL_FROM`, `EMAIL_REPLY_TO` | api, worker | Optional sender overrides |
| `CLIENT_URL`, `APP_BASE_URL`, `ADMIN_BASE_URL` | api, worker (`CLIENT_URL`: hot-game alert links) | Optional link bases in emails (`/unsubscribe`, app, admin) |
| `EMAIL_LOGO_URL`, `FOUNDER_PHOTO_URL` | api, worker (logo) | Optional images in emails |
| `RESEND_WEBHOOK_SECRET` | api | Svix signature of `/api/webhooks/resend` |
| `REDIS_URL` | api, redis, worker (required), core (realtime publish; without it emits do nothing) | Redis for rate limits, the cache (incl. sports answers), webhook dedup and realtime; optional for the API |
| `RATE_LIMIT_ENABLED` | api | `false` turns rate limits off |
| `PORT` | worker | Port, default 4100 |
| `CORS_ORIGINS` | worker | Allowed browser origins, comma-separated; empty allows any outside production, and the worker refuses to start without it when `NODE_ENV=production` |
| `TEST_REDIS_URL` | redis, worker (tests) | Test Redis; the redis package's tests require DB 15; without it the worker's end-to-end socket tests are skipped |
| `SPORTS_API_URL`, `SPORTS_API_KEY` | api | La Neta sports service; the key is server-side only. Not needed when every vendor is in `SPORTS_FEED_VENDORS` |
| `SPORTS_FEED_VENDORS`, `SPORTS_FEED_URL`, `PERPLEXITY_API_KEY` | api | Optional: vendors read from the odds feed directly, its URL, and the key for ranking hot games (without it, the first events by priority) |
| `SPORTS_VENDORS`, `SPORTS_DEFAULT_VENDOR` | api | Comma-separated vendor ids offered; the default for requests without `?vendor=` |
| `NEXT_PUBLIC_CALIENTE_API_URL` | client | `apps/api` base URL for REST, and for Socket.io when `NEXT_PUBLIC_SOCKET_URL` isn't set |
| `NEXT_PUBLIC_SOCKET_URL` | client, admin | Optional: Socket.io address when the worker isn't behind the API URL (local: `http://localhost:4100`) |
| `NEXT_PUBLIC_API_URL` | admin | `apps/api` base URL (default `http://localhost:4000`), and for Socket.io when `NEXT_PUBLIC_SOCKET_URL` isn't set |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | client, admin | Clerk publishable key; needed at build time too |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL`, `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL` | client, admin (sign-in only) | Clerk sign-in/up pages and where to go after them |
| `NEXT_PUBLIC_BASE_URL` | client | The client's own URL (Open Graph images) |
| `NEXT_PUBLIC_CALIENTE_BASE_URL`, `NEXT_PUBLIC_WINNER_TRACKING_URL`, `NEXT_PUBLIC_LA_NETA_ORGANIC_LINK`, `NEXT_PUBLIC_LA_NETA_ORGANIC_URL` | client | Partner and tracking links |
| `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | client | Browser PostHog |

## Deployment and CI

Nothing in the repo yet: no Dockerfiles, Railway config or GitHub Actions. Production still runs the old system ([legacy-architecture.md](legacy-architecture.md)).

## In flight (open PRs)

Built on their branches, not in `main` yet. Each branch's own copy of this file describes its additions.

| PR | Branch | Adds |
|---|---|---|
| #63 | `revert-tremendous` | Tremendous gift-card payouts again (core, webhook, 11 admin routes, delivered email, stuck-orders cron) |
| #64 | `revert-rewards-points-core` | Rewards again: points writer, stations, referrals, social tasks, Genius postbacks, 11 player + 14 admin routes |
| #69 | `telegram-bot` | `apps/telegram-bot`, the Telegram bot |
| #71 | `campaign` | Campaigns, saved segments and their delivery (stacked on #68) |
| #72 | `analytics` | `@laneta/analytics`: PostHog events from `apps/api` |
| #73 | `segments` | Cached excluded users for burst sends (draft, stacked on #68) |
| #74 | `email-queue-rate` | Email queue rate from `EMAIL_RATE_PER_SEC`, 429 pause from `retry-after` |

## Gaps against the target

| Target piece | Status |
|---|---|
| `withErrors` | Not started |
| `@laneta/core` services: email beyond signup, delivery events and unsubscribe (testimonial; the odds-movement, reward and campaign emails that will use `email-queue`), campaigns, segments, rewards, tremendous, reports, affiliate, cacheService, sportsbook adapters, support, notifications/audit | Not started (sportsbook adapters are in `@laneta/sports`, from `sports` #10) |
| `apps/worker` (Socket.io, cron, BullMQ) | Socket.io, the cron and queue runners and the `email` and `comment-moderation` consumers are built; the cron jobs are hot-game alerts, the odds watchlist and the weekly suppression (`digest`), so the old server still runs the other schedulers. The admin API reads the job status and starts manual runs through Redis (`worker:status`, `worker:cron:run`). Nothing enqueues emails yet (the queued emails move with their features). Not started: deploy config. No API route publishes events yet; `apps/client` connects. Two replicas sharing rooms through the adapter and the real Clerk/Postgres path are untested |
| `apps/client` | The old player app is in, upgraded to Next 16 / Clerk 7. Not yet: the landing pages as a route group, deploy config |
| `apps/admin` | The old admin app is in, upgraded to Next 16 / Clerk 7; campaigns, rewards, Tremendous, reports, support, trends and the old email sends are disabled until their API exists. Not yet: deploy config |
| `apps/telegram-bot` | Not started; the old bot is still in use |
| `packages/markets`, `ui`, `config` | Not started; created when a functionality first needs them. `packages/types` has the socket contracts only |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| `DailyStats`, `TelegramDailyStats` models, laneta-server's `dailyStatsSnapshot` job and the admin trends | **Deliberately removed** by the user (2026-12-09) in `remove-daily-stats`: not part of the new system; tables dropped |
| Packages not in the target: `@laneta/redis` (in the code), `@laneta/sports` (branch #10) | An intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Sentry, Cloudflare, Railway services, CI, backups | Not started |
| QStash (listed among the target's external services) | **Deliberately not used**: Resend `scheduledAt` covers the only delayed email; BullMQ covers queued work |
