# La Neta Current Architecture (monorepo)

What exists **in the code** of this repo. The copy on `main` describes `main`; the copy on a feature branch also describes what that branch adds, so it reaches `main` with the feature's PR.

- Kept up to date by the `/architecture` skill (`.claude/skills/architecture/`), run after every feature. A Stop hook asks for it when a branch changes `apps/` or `packages/` without updating this file.
- Where this is heading: [target-architecture.md](target-architecture.md), a copy of the [target diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z).
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Progress per functionality: [MIGRATION.md](../../MIGRATION.md). How each step was built: [docs/build-log/](../build-log/README.md).

**Last updated:** 2026-12-13, branch `revert-tremendous` (with `main` merged in at `37269e8`, after `sports` #10).

## Summary

| Piece | In the code | Not started (target) |
|---|---|---|
| `apps/api` | `GET /api/health`, `GET`/`PATCH /api/user/me`, `POST /api/user/onboarding`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription`, `POST /api/unsubscribe`, `POST /api/webhooks/clerk`, `POST /api/webhooks/resend`, `/api/sports/*`, `GET /api/top-events`, `POST /api/top-events/populate`, `GET /api/admin/hot-games`, `POST /api/admin/hot-games/trigger`, `POST /api/webhooks/tremendous`, 11 Tremendous admin routes under `/api/admin/rewards`; wrappers `withAuth`, `withRole`, `withApiKey`, `withRateLimit`; general rate limit on `/api/*` (`proxy.ts`) | rewards, watchlist, comments, support, other admin routes, other webhooks; `withErrors` |
| `packages/db` | Prisma schema (32 models, 25 enums), 33 migrations, subscription seed, test-DB setup | — |
| `packages/core` | `users`, `onboarding`, `email` (signup emails, unsubscribe), `email-events` (Resend delivery events), `odds-watchlist` (odds-movement check and email), `tremendous` (client, order service, webhook handling, stuck-order sweep) | everything else |
| `packages/redis` | Redis client, cache, rate limiter (Redis and in-memory) | — |
| `packages/sports` | Provider contract, vendor registry, La Neta sports-service provider, odds-feed provider and the top-events pipeline | scheduler cron and hot-game alert wiring (`apps/worker`) |
| `apps/client`, `apps/admin`, `apps/worker`, `apps/telegram-bot` | — | all |
| `packages/types`, `markets`, `ui`, `config` | — | all |
| Data stores | PostgreSQL, Redis | — |
| Deployment / CI | none in repo | Railway services, Cloudflare, GitHub Actions, Sentry, Better Stack |

```mermaid
flowchart TB
  subgraph repo[LaNeta · pnpm workspaces + Turborepo · TypeScript]
    subgraph apps
      API[apps/api<br/>Next.js 16 route handlers · :4000<br/>health · user/me · onboarding · profile · Clerk + Resend + Tremendous webhooks · sports · top-events<br/>proxy.ts: rate limit /api/*]
    end
    subgraph packages
      CORE[@laneta/core<br/>users · onboarding · profile · email · email-events · tremendous]
      DB[@laneta/db<br/>Prisma 7.10 · pg adapter]
      REDISPKG[@laneta/redis<br/>ioredis 5.11 · cache · rate limiter]
      SPORTSPKG[@laneta/sports<br/>provider contract · vendor registry]
    end
  end

  FE[Frontends<br/>still the old apps] -- REST · Clerk Bearer --> API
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
| Tests | Vitest 5 per workspace; DB tests run migrations against `TEST_DATABASE_URL` (its name must contain `test`). |
| Packages | Consumed as TypeScript source (`exports` → `./src/*.ts`); no build step |
| Claude workflow | `.claude/` skills (`/migrate`, `/next`, `/verify`, `/pr-check`, `/build-log`, `/architecture`, …), hooks, `docs/build-log/`, `docs/architecture/` |

## apps/api

Next.js **16.4.6**, React 19, route handlers under `app/api/`. Dev and start on port **4000**. `reactStrictMode`, `poweredByHeader: false`. Depends on `@laneta/core`, `@laneta/db`, `@laneta/redis`, `@laneta/sports`, `@clerk/backend` 3.34, `svix` 2.11 (Resend webhook signatures).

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
| `GET /api/admin/hot-games?search=&sport=&page=&limit=&vendor=` | `admin` / `superadmin` role, or `X-API-Key` | The sports service's hot games, filtered, sorted by score and paged, with `metadata`, `sports` and the service's accumulation info (`lib/admin-hot-games.ts`) | — |
| `POST /api/admin/hot-games/trigger` | `admin` / `superadmin` role, or `X-API-Key`; 10 per minute | Starts a hot-game alert run through `setHotGameAlertTrigger` (`lib/hot-game-alert-trigger.ts`): 409 while running, `hot_games.trigger` in `AuditLog`. **501 until `apps/worker` registers a trigger** | `AuditLog` |
| `GET /api/top-events?vendor=&days=&timezone=&odds=&ai=` | Public | Upcoming events for the vendor's priority leagues plus AI-picked hot games (neutral format). `days` clamped to 1-7; unknown `timezone` 400, any spelling of a zone read as its canonical one; 20 a minute per IP | — (`@laneta/sports`) |
| `POST /api/top-events/populate?vendor=` | `admin` / `superadmin` role, or `X-API-Key`; 10 a minute | Runs the hot-game accumulation now and answers when it has finished (`scheduler`, `hotGamesCount`, `_accumulation`); 409 while a run is going; 501 for a vendor whose provider can't. laneta-server only rate-limited it | — (`@laneta/sports`) |
| `GET /api/sports/event/:eventId/markets?vendor=&search=` | Public | An event's markets (neutral format) | — (`@laneta/sports`) |
| `GET /api/sports/list`, `/:sportCode`, `/:sportCode/:leagueId`, `/market-types/:sportCode` (alias `/odds-types/:sportCode`), `/match-markets/:sportCode?marketType=`, `/event/:eventId/odds?marketType=` | Public | The vendor's raw feed. 404 for an unknown sport, league, event or market type; 200 with `SBClass: []` for a sport with no events; 501 if the provider has no raw feed | — (`@laneta/sports`) |

Sports routes (`lib/sports.ts`): `?vendor=` is optional and case-insensitive (default `SPORTS_DEFAULT_VENDOR`, else the first configured vendor; unknown 400). `?mktSort=` still works as the old name of `?marketType=`. Path and query values are validated before they reach upstream URLs. Upstream 401/403 → 502; 429, timeout or unreachable → 503 with `Retry-After`; missing config → 503. With `REDIS_URL` set, answers are cached with laneta-server's rules (see `@laneta/sports`); events for a sport or league come back soonest first.
| `POST /api/webhooks/tremendous` | Signed webhook (`Tremendous-Webhook-Signature: sha256=<HMAC-SHA256 of the raw body>`, `TREMENDOUS_WEBHOOK_SECRET`, constant-time) | Order and reward events (real shape: `{ uuid, event, payload: { meta, resource }, created_utc }`, the order under `payload.meta`): the event is stored in `TremendousWebhookEvent` and applied **before** answering; statuses only move forward; an unknown order or an untracked event changes nothing; the player gets the delivered email once. 500 no secret, 401 `invalid signature`, 400 `malformed body`, 500 `Webhook handling failed` (storage or handler error, so Tremendous retries), 200 `{ received: true }` or `skipped: "duplicate"`. Not rate limited. The admin socket event waits for `apps/worker` | `tremendous` |

Tremendous admin routes (`apps/api/app/api/admin/rewards/`, wrapper `lib/tremendous-admin.ts`), all `admin` or `superadmin` through `withRole`. *Limited* = the `sensitive` policy (10 a minute per admin); *gated* = 503 `tremendous_disabled` unless `TREMENDOUS_ENABLED` is exactly `true`. Errors: a `TremendousError` keeps its status (`{ success: false, error, details? }`), anything else is 500 `Internal server error`. `:id` is the claim (a `UserStation`). Each write hands its audit entry (`rewards.claim.*`, `rewards.webhook.replay`) to `audit()`, which goes to `tremendousAdminAudit.write`: a no-op until `admin` (#68) makes it an AuditLog row; a failing write is logged, never failing the payout. The socket events are not ported yet (`apps/worker`).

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

Deferred to later features: the testimonial email (24h after signup; will use Resend `scheduledAt`, QStash is not used), campaign counters and admin socket events on email events, PostHog events (`user_logged_in`, `onboarding_completed`, `user_profile_updated`, `alerts_toggled`, `affiliate_tracking_saved`), the organic affiliate click fallback, referral processing, the `user:created` admin socket event.

## Packages

### @laneta/core

Business logic shared by apps; depends on `@laneta/db`, `zod` 4, `libphonenumber-js`, `resend` 6.42. Exported by subpath:

| Subpath | Contents |
|---|---|
| `@laneta/core/users` | `findAuthUserByClerkId`, `createUserFromClerk`, `updateUserFromClerk`, `linkOrCreateUserFromClerk`, `deleteUserByClerkId` (soft delete in one transaction), `formatUserResponse`, defaults, `EmailInUseError`. Internal: field rules shared by onboarding and profile (phone normalisation against `phoneCountry`, time zone, amount, minutes, email preferences, brand list) |
| `@laneta/core/onboarding` | `validateOnboarding` (zod), `completeOnboarding` |
| `@laneta/core/profile` | `validateProfileUpdate`, `updateProfile` (one transaction, database writes only), `clerkNameUpdate`, `validateTracking`, `saveTracking`, `toggleAlerts` |
| `@laneta/core/email` | `sendSignupEmails` (never throws; optional `waitMs` cutoff, later emails reported `"pending"`), `sendWelcomeEmail` (writes `EmailLog` queued → sent / failed, only while the row is still `queued`, so a status the Resend webhook recorded first is kept; retries network, timeout, 5xx and rate-limit failures: 3 attempts of 5s max, ~1s/~3s backoff, same row and idempotency key), `SIGNUP_EMAIL_WAIT_MS`, `DEFAULT_RETRY`, `sendNewUserAdminNotification` (one attempt, 5s max), `EmailSender` (Resend by default, replaceable in tests), `EmailSendError`, `EmailConfigError`, `unsubscribeUser` (token check, `ACTIVE` users only, upserts preferences; `invalid_token` / `not_found` / `unsubscribed`), `UNSUBSCRIBE_PREFERENCES`. Internal: laneta-server's templates and layout, `EmailTemplate` subject overrides, HMAC unsubscribe tokens (same as laneta-server). Idempotency keys `welcome:<userId>`, `admin_new_user:<userId>` |
| `@laneta/core/email-events` | `applyResendEmailEvent` (zod-checked payload → `applied` / `skipped` / `ignored`; conditional writes, safe to repeat) |
| `@laneta/core/odds-watchlist` | Watchlist odds-movement alerts (laneta-server `oddsWatchlistScheduler`, `sendOddsMovementEmail`). `checkOddsWatchlist(deps)`: watched games not started (5000 at most, `ACTIVE` users); per event, 3 at a time, `fetchOdds(eventId, marketType)` (market type by sport, MRES by default), a snapshot stored, compared with the previous one; notifies when a price moves by 0.15 or more (absolute decimal odds, with float tolerance) or crosses the user's target (the target message wins), unless `oddsAlerts` is off; offline users get one email with all their movements (`sendEmail`); snapshots over 24 h and watched games over 24 h past their start are deleted. `notify`, `fetchOdds` and `sendEmail` are injected: the cron job, the socket and the email queue are in `apps/worker`, not wired yet. `extractSelections` reads the raw feed shape. `sendOddsMovementEmail(user, movements, { enqueue })`: `resolveSubject("odds_movement_alert")`, a `queued` `EmailLog`, one queued email with unsubscribe headers (row `failed` if queuing throws); `oddsMovementAlertContent`, `oddsToAmount` (what a $1,000 stake returns) |
| `@laneta/core/email` (reward delivered) | `sendRewardDeliveredEmail`: "your reward is on the way" (Spanish, `promotion` subject override, `EmailLog`, welcome-style retries, idempotency key `reward_delivered:<orderId>`, never throws); sent directly through Resend, not queued, since the email queue isn't on `main` |
| `@laneta/core/tremendous` | Gift-card payouts for claimed stations. `createOrderForClaim` (order row `creating` under a lock, `POST /orders` with our `external_id`, answer saved; a failure leaves it `creating` and the retry reuses the id), `approveSend`, `rejectClaim` (station back to `available`; only a `claimed` station, only a `pending_approval` or `delivery_failed` order), `syncOrderStatus`, `markDeliveredManually`, `getBalance` (60 s cache), `ensureSufficientBalance` (amount + 5%, a balance in another currency, such as a USD funding source, skips the check and Tremendous decides), `findStuckOrders`, `decorateOrder`, `updateAdminNotes`. **`applyOrderStatus` is the only writer of an order's status**: it locks the order, checks `canTransition` (final states never change, no moves backwards) and updates the order and its station in one transaction (`delivered` fulfils the station; `canceled` / `order_failed` free it and detach the order); returns `changed` so callers send sockets and emails once. Webhooks: `verifyWebhookSignature` (`sha256=` HMAC, constant time), `handleWebhookEvent` (matched by order id, reward id or external id), `recordAndProcessWebhook` (event stored first; a storage error is thrown; an unfinished event is processed again when retried), `replayWebhookEvent`. Client: `fetch`, 15 s timeout, 3 attempts on network, 429 and 5xx, no bodies in logs. Amounts: 1 point = 1 MXN, rounded up to whole pesos, 1 to `TREMENDOUS_MAX_AMOUNT`. `notifyOrderChange` emails the player once when Tremendous delivers (webhook, sync, sweep, replay; not for a hand-closed order); `runStuckOrderSweep` re-syncs stuck orders (no cron yet); `listWebhookEvents`. Not wired yet: socket events and the cron (`apps/worker`); the admin routes' audit entries are written once `admin` (#68) is in |

### @laneta/redis

`ioredis` **5.11.1**; no dependency on Next.js, Prisma or core. Exports from `.`:

| Export | Contents |
|---|---|
| Client | `createRedisClient`, `getSharedRedisClient` (null without `REDIS_URL`), `closeSharedRedisClient`, `isRedisReady`, `waitForRedis` (≤1 s, only while the first connection opens), `pingRedis`. Reconnects forever in the background |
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
- Scripts: `db:generate`, `db:migrate`, `db:deploy`, `db:seed` (subscription rows, `prisma/seed.ts`), `db:studio`.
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
| Redis | In use when `REDIS_URL` is set; optional (the API works without it) | `@laneta/redis`: rate limits, cache; Resend webhook dedup (`webhook:svix:<id>`); sports answers (`sports:*`, `top-events-response:*`) |

## External services

| Service | Status | Used for |
|---|---|---|
| Clerk | In use | Token verification, users API, `user.*` webhooks |
| Resend | In use (`@laneta/core/email`, `/api/webhooks/resend`) | Welcome email and new-signup notification; delivery events update `EmailLog` |
| QStash | **Not used** | laneta-server used it only to delay the testimonial email; Resend `scheduledAt` replaces it |
| La Neta sports service | In use | `/api/sports/*` and `/api/top-events`, through `@laneta/sports` |
| Odds feed (direct), model API for hot-game ranking | Optional, for vendors in `SPORTS_FEED_VENDORS` | `@laneta/sports` odds-feed provider; ranking with `PERPLEXITY_API_KEY` when set |
| Tremendous | In use (`@laneta/core/tremendous`, `/api/webhooks/tremendous`, `/api/admin/rewards`); no cron or socket events yet | Reward payouts: orders, approvals, balance, webhooks |
| Sportsbooks (direct), Genius, Chatbase, OpenAI, Perplexity, PostHog, Telegram, Sentry | Not yet | — |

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
| `REDIS_URL` | api, redis | Redis for rate limits, the cache (incl. sports answers) and webhook dedup; optional |
| `RATE_LIMIT_ENABLED` | api | `false` turns rate limits off |
| `TEST_REDIS_URL` | redis (tests) | Test Redis; must use DB 15 |
| `SPORTS_API_URL`, `SPORTS_API_KEY` | api | La Neta sports service; the key is server-side only. Not needed when every vendor is in `SPORTS_FEED_VENDORS` |
| `SPORTS_FEED_VENDORS`, `SPORTS_FEED_URL`, `PERPLEXITY_API_KEY` | api | Optional: vendors read from the odds feed directly, its URL, and the key for ranking hot games (without it, the first events by priority) |
| `SPORTS_VENDORS`, `SPORTS_DEFAULT_VENDOR` | api | Comma-separated vendor ids offered; the default for requests without `?vendor=` |

## Deployment and CI

Nothing in the repo yet: no Dockerfiles, Railway config or GitHub Actions. Production still runs the old system ([legacy-architecture.md](legacy-architecture.md)).

## In flight (open PRs)

Built on their branches, not in `main` yet. Each branch's own copy of this file describes its additions.

| PR | Branch | Adds |
|---|---|---|
| #28 | `watchlist` | `GET`/`POST /api/watchlist`, `PATCH`/`DELETE /api/watchlist/:eventId/:selectionName` |
| #30 | `errors` | Sentry error reporting, `withErrors`, JSON 404 for unknown `/api` paths |
| #32 | `rewards-points-core` | Single points writer, stations, referrals, 7 `/api/rewards` routes |
| #33 | `admin-core` | Admin users, role, ban, preferences, soft delete, stats, audit log, search |
| #34 | `worker` | `apps/worker`: Socket.io server, realtime publisher, socket event types |

## Gaps against the target

| Target piece | Status |
|---|---|
| `withErrors` | Not started |
| `@laneta/core` services: email beyond signup, delivery events and unsubscribe (testimonial, queued alerts), campaigns, segments, rewards, tremendous (in the code: core, webhook route, 11 admin routes, delivered email, sweep function; not yet: the cron job and socket events, which need `apps/worker` #34), reports, topEvents, comments, affiliate, cacheService, sportsbook adapters, support, notifications/audit | Not started (sportsbook adapters are in `@laneta/sports`, from `sports` #10) |
| `apps/worker` (Socket.io, cron, BullMQ) | Not started; the old server still runs all background work |
| `apps/client`, `apps/admin`, `apps/telegram-bot` | Not started; the old frontends and bot are still in use |
| `packages/types`, `markets`, `ui`, `config` | Not started; created when a functionality first needs them |
| `Report`, `SupportTicket`, `SupportMessage` models (admin reports, Chatbase escalations) | **Deliberately removed** in `db-changes` (#18); bring back when reports or support are migrated |
| `DailyStats`, `TelegramDailyStats` models, laneta-server's `dailyStatsSnapshot` job and the admin trends | **Deliberately removed** by the user (2026-12-09) in `remove-daily-stats`: not part of the new system; tables dropped |
| Packages not in the target: `@laneta/redis` (in the code), `@laneta/sports` (branch #10) | An intended split of what the target puts in `@laneta/core` (cacheService, sportsbook adapters) |
| Sentry, Cloudflare, Railway services, CI, backups | Not started |
| QStash (listed among the target's external services) | **Deliberately not used**: Resend `scheduledAt` covers the only delayed email; BullMQ covers queued work |
