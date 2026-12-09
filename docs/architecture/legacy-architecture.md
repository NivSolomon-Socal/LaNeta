# La Neta Legacy Architecture (old repos)

How La Neta runs **today**, across the 4 old repos in `../La Neta- Old/`. This is the starting point of the migration. The target is described in [target-architecture.md](target-architecture.md).

All facts below come from reading the old code (paths are relative to each repo). Where something is inferred rather than seen in code, it says so.

## Overview

Four separate repos, deployed as separate Railway services. One Express process does almost everything on the backend: REST API, admin API, webhooks, Socket.io, cron schedulers and BullMQ workers. The Telegram bot is a separate TypeScript app inside the server repo that imports the server's code.

```mermaid
flowchart TB
  V[Visitors] --> LP
  P[Players] --> CLIENT
  A[Admins] --> ADMIN
  T[Telegram users] --> BOT

  subgraph fe[Frontends · Next.js 14 · separate repos and domains]
    LP[laneta-lp-dev<br/>landing · :3000]
    CLIENT[laneta-client-main<br/>player app · :3000]
    ADMIN[laneta-admin-main<br/>back office · :3001]
  end

  LP -- CTA links to /sign-up, /sign-in<br/>+ var1/var2 + ph_did --> CLIENT

  subgraph srv[laneta-server · Express 5 · one Node process · :3002]
    HTTP[REST + admin API<br/>+ webhooks]
    SOCK[Socket.io<br/>in-memory, no adapter]
    CRON[6 node-cron jobs]
    Q[BullMQ workers<br/>email · comment-moderation]
  end

  BOT[telegram-bot<br/>grammy · :3003<br/>separate process, imports server code]

  CLIENT -- REST via own /api proxy + direct calls<br/>Clerk Bearer --> HTTP
  ADMIN -- REST axios · Clerk Bearer --> HTTP
  CLIENT <-. socket.io .-> SOCK
  ADMIN <-. socket.io .-> SOCK

  HTTP --> PG[(PostgreSQL<br/>Prisma 7 · 37 models)]
  HTTP --> REDIS[(Redis)]
  CRON --> PG
  Q --> REDIS
  BOT --> PG
  BOT --> REDIS

  srv -- outbound --> EXT[Caliente odds feed · Clerk · Resend · QStash<br/>Tremendous · OpenAI · Perplexity · PostHog · Gmail SMTP]
  BOT -- Bot API --> TG[Telegram]
  EXT -. webhooks: Clerk, Resend, QStash,<br/>Tremendous, Genius .-> HTTP
```

### Services at a glance

| Service | Repo | Tech | Port | Deploy config in repo |
|---|---|---|---|---|
| Landing | `laneta-lp-dev` | Next.js 14 App Router, React 18 | 3000 | Dockerfile (node:18-alpine, `next start`) + `railway.toml` |
| Player app | `laneta-client-main` | Next.js 14 App Router, React 18 | 3000 | Dockerfile (node:18-alpine, `next start`) + `railway.toml` |
| Admin | `laneta-admin-main` | Next.js 14.2.35 App Router, React 18, shadcn | 3001 | None (Railway auto-detect, inferred) |
| API server | `laneta-server` | Express 5, Node (no engine pinned) | 3002 | None (Railway auto-detect, inferred). `build` = `prisma generate && prisma migrate deploy`, `start` = `node server.js` |
| Telegram bot | `laneta-server/telegram-bot` | TypeScript, grammy, Express 4, Node ≥ 20 | 3003 | None; README describes it as its own Railway service |
| PostgreSQL | — | Postgres via `pg` Pool + `@prisma/adapter-pg` | — | Managed (Railway) |
| Redis | — | node-redis (cache, rate limits) + ioredis (BullMQ) | — | Managed; no eviction config in repo |

CI: the only GitHub workflow in the repos is a Claude Code PR review (`.github/workflows/claude-review.yml`). There is no lint/test/deploy pipeline, and migrations run in the server's `build` script.

## laneta-server (Express API)

### Key dependencies

| Area | Packages |
|---|---|
| Web | `express ^5.1.0`, `cors` (no helmet, no express-rate-limit) |
| Database | `prisma` / `@prisma/client ^7.4.0`, `@prisma/adapter-pg`, `pg` |
| Realtime | `socket.io ^4.8.3` |
| Queues / Redis | `bullmq ^5.70`, `ioredis ^5.9`, `redis ^5.9` |
| Scheduling | `node-cron ^4.2`, `@upstash/qstash ^2.10` |
| Email | `resend ^6.9`, `nodemailer ^7` (error alerts only) |
| Auth / webhooks | `@clerk/express`, `@clerk/backend`, `svix` |
| AI | `openai ^6`, `@perplexity-ai/perplexity_ai` |
| Other | `posthog-node`, `winston`, `axios`, `exceljs`, `xml2js`, `p-limit` |

### Startup sequence (`server.js`)

1. `dotenv`, winston logger, `validateEnv()` (exits if `DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_WEBHOOK_SECRET` or `PERPLEXITY_API_KEY` is missing).
2. Module-load side effects: PostHog client, Prisma client (pg Pool adapter), SSR middleware loader.
3. `trust proxy: loopback`, CORS from `ALLOWED_ORIGINS` (falls back to a hard-coded list of localhost, Railway and laneta.ai domains).
4. `prisma.$connect()`, then **seeds on every boot**: Free/Premium `Subscription` upserts, banned words, reward tasks/stations.
5. Redis connect (the app keeps running without cache if Redis is down).
6. Webhooks mounted **before** body parsing and Clerk, with `express.raw`.
7. `express.json` / `urlencoded` (50 MB limit), global `generalRateLimit`, `/api/unsubscribe`, then global `clerkMiddleware()` (populates auth, doesn't block).
8. API routers, then `GET /health`, then static/SSR for a sibling `../client/dist` build (legacy; `GET /` is server-rendered from it), then `notFound` and `errorHandler`.
9. `http.createServer` + `socketService.initialize`, `listen(PORT || 3002)`.
10. After listen: topEvents scheduler, email worker, digest (suppression) scheduler, moderation worker, daily stats snapshot, odds watchlist, Tremendous stuck orders, campaign scheduler. If Redis has no accumulated hot games, topEvents runs once immediately.

Graceful shutdown (SIGTERM/SIGINT) stops 4 of the 6 schedulers, the email worker and queue, PostHog, Socket.io, the HTTP server and Prisma. It does **not** stop `dailyStatsSnapshot`, `tremendousStuckOrderScheduler`, the moderation worker, or the Redis clients.

`unhandledRejection`, `uncaughtException` and startup failures send an error email over Gmail SMTP in production.

### Middleware

| Middleware | File | Behavior |
|---|---|---|
| `clerkAuthMiddleware` | `middleware/clerkAuth.js` | Global `clerkMiddleware()`, populates auth |
| `requireAuthentication` | same | Skipped when the internal API key is present; otherwise `getAuth()`, falling back to `verifyToken` on the Bearer token. 401 JSON |
| `attachUser` | same | Loads the Prisma `User` by `clerkId` into `req.user`; 403 if banned; backfills affiliate tracking if missing |
| `requireRole(...roles)` | `middleware/roleAuth.js` | Checks `req.user.role`; 401/403 |
| `allowInternalApiKey` | `middleware/internalApiKey.js` | `X-API-Key` == `INTERNAL_API_KEY` → `req.user = { role: 'superadmin' }`, bypassing Clerk and role checks |
| Rate limiters | `middleware/rateLimiter.js` | Custom Redis Lua INCR+EXPIRE, fixed window. `general` 100/min per IP (global), `sensitive` 10/min, `strict` 2/h, `comment` 10/h per user. **Fail open** when Redis is down |
| `errorHandler` | `middleware/errorHandler.js` | Logs, `posthog.captureException`, SMTP error email for ≥ 500 in production |
| SSR | `middleware/ssrMiddleware.js` | Renders `../client/dist/server/ssr-entry.cjs`, data via `ssrDataService` calling the API with `SERVER_API_KEY` |

### Routes

Auth legend: **APIKEY** = `allowInternalApiKey`, **AUTH** = `requireAuthentication`, **USER** = `attachUser`, **ROLE** = `requireRole('admin','superadmin')`.

| Mount | File | Routes | Auth |
|---|---|---|---|
| `/api/sports` | `routes/sports.js` | 8 | Public (proxies the Caliente feed) |
| `/api/top-events` | `routes/topEvents.js` | 2 | Public; `POST /populate` has only the strict rate limit, **no auth** |
| `/api/user` | `routes/user.js` | 6 | AUTH, USER |
| `/api/watchlist` | `routes/watchlist.js` | 4 | AUTH, USER |
| `/api/rewards` | `routes/rewards.js` | 11 | AUTH, USER |
| `/api` (comments) | `routes/comments.js` | 7 | Reads public; writes AUTH, USER |
| `/api/unsubscribe` | `routes/unsubscribe.js` | 1 | HMAC token (`UNSUBSCRIBE_SECRET` → `JWT_SECRET` → hard-coded fallback) |
| `/api/admin` | `routes/admin.js` | 42 | APIKEY, AUTH, USER, ROLE (some routes superadmin-only) |
| `/api/admin/reports/custom` | `routes/adminReportsCustom.js` | 7 | APIKEY, AUTH, USER, ROLE |
| `/api/admin/campaigns` | `routes/adminCampaigns.js` | 28 | APIKEY, AUTH, USER, ROLE |
| `/api/admin/segments` | `routes/adminSegments.js` | 8 | APIKEY, AUTH, USER, ROLE |
| `/api/admin/email-templates` | `routes/adminEmailTemplates.js` | 5 | APIKEY, AUTH, USER, ROLE |
| `/api/admin/rewards` | `routes/adminRewards.js` | 25 | AUTH, USER, ROLE (the only admin router without the API key) |
| `GET /health` | `server.js` | 1 | Public; status, uptime, Redis state |

<details>
<summary>Player and public endpoints</summary>

- **`/api/sports`**: `GET /list`, `/market-types/:sportCode`, `/odds-types/:sportCode`, `/event/:eventId/markets`, `/match-markets/:sportCode`, `/:sportCode/:sbTypeId`, `/:sportCode`, `/event/:eventId/odds`. Note: `/event/:eventId/odds` is registered after `/:sportCode/:sbTypeId`, so the generic route matches first.
- **`/api/top-events`**: `GET /`, `POST /populate`
- **`/api/user`**: `GET /me`, `PATCH /me`, `PATCH /tracking`, `POST /onboarding`, `POST /alerts/toggle`, `GET /subscription`
- **`/api/watchlist`**: `GET /`, `POST /`, `PATCH /:eventId/:selectionName`, `DELETE /:eventId/:selectionName`
- **`/api/rewards`**: `POST /apply-referral`, `GET /tasks`, `GET /my-points`, `GET /progress`, `POST /stations/:id/claim` (2/h), `GET /referral`, `POST /feedback`, `POST /social-follow`, `GET/POST /upload-post`, `POST /telegram-join`
- **comments**: `GET /events/:eventId/comments`, `GET /comments/:id`, `GET /comments/:id/replies`, `POST /comments`, `DELETE /comments/:id`, `POST /comments/:id/like`, `POST /comments/:id/report`
- **`/api/unsubscribe`**: `POST /`
</details>

<details>
<summary>Admin endpoints</summary>

- **`/api/admin`** (42): email suppress/test/stats/logs; segments; users list/detail/role/ban/delete/preferences; stats + trends; system health; hot games + trigger; watchlist stats/items; online users, broadcast; audit log; search; reports list/detail/generate; support tickets (create, list, detail, reply, status, count); comments all/reports/flagged/status/stats/ban/unban; banned words CRUD.
- **`/api/admin/reports/custom`** (7): `GET /schema`, `POST /nl`, `POST /`, `POST /export`, `GET /saved`, `POST /saved/:id/run`, `DELETE /saved/:id`
- **`/api/admin/campaigns`** (28): campaign CRUD, templates, audience preview, preview/test/send/schedule/unschedule/cancel, recipients, stats, and the same set per step plus reorder and send-now.
- **`/api/admin/segments`** (8): CRUD, preview, refresh-count, from-config.
- **`/api/admin/email-templates`** (5): list, get, put, delete, reset.
- **`/api/admin/rewards`** (25): tasks, stations, claims (approve-claim, approve-send, reject, resync, mark-delivered, notes, order), stuck orders, webhook events + replay, Tremendous balance, social claims, post submissions, bonus, stats, users. Claim actions also require `TREMENDOUS_ENABLED`.
</details>

### Webhooks

| Path | Method | Verification | Handles |
|---|---|---|---|
| `/api/webhooks/clerk` | POST | Svix, `CLERK_WEBHOOK_SECRET` | `user.created/updated/deleted` → User rows, `user:created` to admins |
| `/api/webhooks/resend` | POST | `resend.webhooks.verify` (Svix), `RESEND_WEBHOOK_SECRET`; Redis dedup on svix-id | Delivery/open/click/bounce/complaint → `EmailLog`, campaign counters, suppression; `email.received` → `SupportTicket`; `contact.unsubscribed` |
| `/api/webhooks/qstash` | POST | QStash `Receiver` (current/next signing keys) | `testimonial` email only |
| `/api/webhooks/tremendous` | POST | HMAC-SHA256 of raw body, timing-safe, `TREMENDOUS_WEBHOOK_SECRET` | Order status; stored in `TremendousWebhookEvent` for replay. Replies 200 first, then processes |
| `/api/webhooks/genius` | GET `/signup`, `/fd` | Optional `?secret=` == `GENIUS_POSTBACK_SECRET`; **unverified if unset** | Affiliate postbacks → `caliente_signup` / `caliente_fd` points. Always 200 |

### Services (`services/`)

| Area | Files | Does | External |
|---|---|---|---|
| Odds | `calienteApi.js`, `cacheService.js` | Caliente XML odds feed, cached in Redis 180 s | Caliente |
| Top events | `topEvents/*` | Fetch events, filter upcoming, AI ranking, add odds, build `/api/top-events` payload | Caliente, Perplexity `sonar-pro` |
| Competitor odds | `competitorOdds.js` | Deterministic **fake** "Winner.mx" odds | — |
| Realtime | `socketService.js`, `notificationService.js` | Socket.io; notifications online, email fallback offline | — |
| Email | `email/*` | System emails, campaigns, templates, overrides, engagement segmentation, BullMQ queue + worker | Resend, QStash |
| Comments | `comments/*` | Banned-word filter, AI moderation (flags only, fails open), moderation queue | OpenAI `gpt-4o-mini` |
| Rewards | `rewards/*` | Points (dedup, limits, cooldowns), referrals, stations | PostHog |
| Tremendous | `tremendous/*` | Gift-card orders (create/approve/sync/cancel), retrying client | Tremendous (default base URL: testflight sandbox) |
| Reports | `reportGenerator.js`, `reports/*` | Fixed reports, custom builder (catalog, SQL runner, CSV/XLSX export, NL→config) | OpenAI |
| Affiliate | `affiliate/*` | Build affiliate URLs (var1/var2/area); click-id fallback for untracked users | Caliente affiliate redirect |
| Audit | `auditLog.js` | Fire-and-forget `AuditLog` + `audit:action` | — |
| SSR | `ssrDataService.js` | Calls own API with `SERVER_API_KEY` for SSR data | — |

## Data

### PostgreSQL / Prisma

- Prisma 7.4, provider `postgresql`, client generated to `generated/prisma`, `PrismaPg` adapter over a `pg.Pool` (`configs/prisma.js`).
- **37 models, 27 enums, 23 migrations** (`20260403174911_reports_and_support` → `20260518133354_add_telegram_bot_schema`).
- Migrations run in the server's `build` script (`prisma migrate deploy`). Seeds: `prisma/seed.js` plus `prisma/seeds/*`; some also run on every boot.

| Domain | Models |
|---|---|
| Users | `User` (Clerk-synced; role, ban, onboarding, time zone, affiliate clickId/network, referredBy), `UserPreferences`, `Subscription` |
| Email | `EmailLog`, `EmailTemplate` |
| Campaigns | `Campaign`, `CampaignStep`, `CampaignRecipient`, `Segment` |
| Admin / stats | `AuditLog`, `DailyStats` (not migrated: removed from the new system, 2026-12-09), `Report` |
| Support | `SupportTicket`, `SupportMessage` (from inbound email) |
| Comments | `Comment`, `CommentLike`, `CommentReport`, `BannedWord`, `CommentBan` |
| Watchlist / odds | `WatchlistItem`, `OddsSnapshot` |
| Rewards | `RewardTask`, `PointTransaction`, `UserPoints`, `RewardStation`, `UserStation`, `ReferralCode`, `SocialFollowClaim`, `UserPostSubmission`, `TremendousOrder` (MXN), `TremendousWebhookEvent` |
| Telegram | `TelegramUser`, `TelegramWatchlistItem`, `BotClick`, `TelegramChannel`, `ChannelPost`, `TelegramDailyStats` (the last three exist in the schema but are unused in code; `TelegramDailyStats` (not migrated: removed from the new system, 2026-12-09)) |

### Redis

Two client libraries against the same Redis: **node-redis** (`configs/redis.js`) for cache and rate limits, **ioredis** (`configs/ioredis.js`) for BullMQ and the bot's rate limits. `REDIS_URL` (TLS for `rediss://`) or `REDIS_HOST/PORT/PASSWORD/DB`.

| Key / use | TTL |
|---|---|
| `caliente:<endpoint>:<hash>` odds feed cache | 180 s |
| `top-events:...` cache | 24 h |
| `lock:top-events:...` (SET NX) | 120 s |
| `hot-games:accumulated` | 7 days |
| `hot-games:client-cache` | 60 min |
| `top-events-response:...` | 180 s (900 s from route) |
| `email_template:<type>` overrides | 60 s |
| `engagement:excluded` | 5 min |
| `webhook:svix:<id>` Resend dedup | 300 s → 24 h |
| `posthog:logged_in:<sessionId>` | 1 h |
| `rl:general`, `rl:strict`, `rl:sensitive`, `rate:comment:<userId>` | window |
| `bot:rate:min:<id>`, `bot:rate:hour:<id>` (bot) | 1 min / 1 h |
| BullMQ `email`, `comment-moderation` queues | — |

No Socket.io Redis adapter, and no maxmemory / eviction settings in the repo.

## Realtime (Socket.io)

Attached to the API's HTTP server (`services/socketService.js`). Path `/socket.io`, polling + websocket, same CORS allowlist.

- **Single instance only:** default in-memory adapter, connected users kept in in-memory Maps.
- **Auth:** requires `handshake.auth.token` and `clerkId`, but **the token is not verified** (TODO in code, line 39); the server trusts the `clerkId` it's sent. Joining `admin` does check the DB role.
- **Rooms:** `user:<clerkId>` (auto), `alerts:sports`, `comments:<eventId>`, `admin`.
- **Client → server:** `ping`, `subscribe:alerts`, `unsubscribe:alerts`, `join:comments`, `leave:comments`, `join:admin`.

| Event | To | Emitted by |
|---|---|---|
| `connected`, `pong`, `admin:joined` | socket | socketService |
| `notification` | user / all | notificationService, admin broadcast |
| `system` | all | notificationService |
| `rewards:points_earned`, `rewards:claim_fulfilled`, `rewards:claim_rejected`, `rewards:claim_failed` | user | rewards services, Tremendous orders |
| `rewards:post_submission_reviewed` | user | `routes/adminRewards.js` |
| `comment:new`, `comment:deleted` | `comments:<eventId>` | `routes/comments.js` |
| `comment:liked` | literal room `comments:*` — **reaches nobody** (`routes/comments.js:285`) | `routes/comments.js` |
| `user:created` | admin | Clerk webhook |
| `email:delivered`, `campaign:progress`, `support:new_message` | admin | Resend webhook |
| `audit:action` | admin | auditLog |
| `tremendous:order:updated` | admin | Tremendous orders / webhook |
| `scheduler:completed` | admin | schedulers |
| `watchlist:updated` | admin | odds watchlist scheduler |
| `report:generated` | admin | reports |
| `hotgames:updated`, `segment:updated` | admin | listened for in admin; emitter not confirmed in server |

## Background work (inside the API process)

All cron jobs use node-cron with `America/Mexico_City` and start after `listen`. Because they live in the API process, **running more than one API replica would run every job more than once.**

| Job | File | Schedule | Does |
|---|---|---|---|
| Campaign steps | `scheduler/campaignScheduler.js` | `* * * * *` | Due `CampaignStep`s → resolve audience, create recipients, enqueue; promote relative steps; roll up status |
| Odds watchlist | `scheduler/oddsWatchlistScheduler.js` | `*/30 * * * *` | Re-fetch odds for watched items; on move ≥ 0.15 notify online users by socket, offline users by one batched email; `watchlist:updated` |
| Tremendous stuck orders | `scheduler/tremendousStuckOrderScheduler.js` | `*/30 * * * *` | Re-sync orders stuck in creating > 5 min, approved > 15 min, pending_approval > 24 h |
| Top events | `scheduler/topEventsScheduler.js` | `0 9 * * 1,4` (Mon, Thu) | Caliente events 3–7 days out, 10 new Perplexity picks per run, add odds, store in Redis, hot-game alerts; also runs at boot if empty |
| Suppression ("digest") | `scheduler/digestScheduler.js` | `0 9 * * 1` (Mon) | Turn off alerts for dead users and users with 5 unopened emails in a row. **No weekly digest is actually sent** |
| Daily stats | `scheduler/dailyStatsSnapshot.js` | `55 23 * * *` | Upsert `DailyStats` (not migrated: removed from the new system, 2026-12-09) |

| Queue | Job | Settings | Does |
|---|---|---|---|
| `email` (BullMQ) | `send-email` (single or batch) | 3 attempts, exp. backoff 5 s; worker concurrency 2, limiter 4 jobs/s | Send via Resend, update `EmailLog` and campaign counters |
| `comment-moderation` (BullMQ) | `moderate` (2 s delay) | 2 attempts; concurrency 3 | OpenAI moderation |
| QStash | testimonial | `delay: 24h`, 3 retries → `/api/webhooks/qstash` | Only QStash use; campaigns use the per-minute cron instead |

## Email

- **Resend** for all user-facing email. Default sender `LA NETA <notifications@lanetamailer.com>` (`EMAIL_FROM`, `EMAIL_REPLY_TO` override).
- Templates are HTML builders in JS (`services/email/emailTemplates.js`), with admin-editable overrides in the `EmailTemplate` table, and Mustache-style `{{var}}` campaign rendering.
- **Gmail SMTP** (`configs/transporter.js`, nodemailer) is used **only** for production error alerts (`utils/errorEmail.js`, 5-min in-memory throttle). The module `process.exit(1)`s at import if `EMAIL_ADMIN` / `EMAIL_PASSWORD` are missing.
- Inbound email to Resend becomes a support ticket.

## Telegram bot (`laneta-server/telegram-bot`)

- Separate TypeScript package (`laneta-telegram-bot`): grammy ^1.30, `@grammyjs/auto-retry`, Express 4, zod. Not started by `server.js`.
- Express on `PORT` (default 3003) with `GET /healthz` (checks Postgres and Redis).
- `BOT_MODE=longpoll` (default) or `webhook` (`POST /telegram/webhook/:pathSecret` + header secret; `npm run rotate-webhook` registers it).
- Commands: start, menu, hot, sport aliases (futbol, basquet, tenis, box, americano, beisbol), watchlist, help, stop, privacy, settings. Callbacks: `page:`, `ev:`, `wl:`, `pr:delete`. Middleware: user upsert, Redis rate limit (20/min, 60/h), PostHog, errors. i18n: `es.json` only.
- **Coupled to the server by import:** `src/shared/index.ts` imports the server's Prisma, Redis/ioredis, PostHog, logger, Caliente API, top-events builders, affiliate helpers, competitor odds and sports codes.
- Uses `TelegramUser`, `TelegramWatchlistItem`, `BotClick`.

## Frontends

### laneta-client-main (player app)

- Next ^14.2.35, React 18, App Router in `src/app`. Clerk v6 (`esES` localization), posthog-js, socket.io-client, tailwind, framer-motion. No React Query, i18n or Chatbase.
- **Routes:**
  - Public: `/`, `/privacy-policy`, `/terms-of-use`, `/unsubscribe`, `/comment/[id]` (shareable)
  - Auth: `/sign-in`, `/sign-up`, `/onboarding`
  - App: `/dashboard`, `/en-vivo`, `/event/[eventId]`, `/watchlist`, `/rewards`, `/profile`
  - Sports: `/futbol`, `/americano`, `/basketball`, `/baseball`, `/tennis`, `/box` (Caliente codes FOOT, AMFO, BASK, BASE, TENN, BOXI)
- **Own route handlers (`src/app/api/`):** a proxy layer that forwards a Clerk Bearer token to the server for `user/*`, `rewards/*`, `top-events`, some `sports/*`; plus `og/comment/[id]` (edge OG image) and `submit-offer` (stub, persists nothing).
- **Direct calls** from browser/server components to `NEXT_PUBLIC_CALIENTE_API_URL` for sports, watchlist, comments and unsubscribe. So the server is reached two ways.
- **Auth:** `clerkMiddleware` protects everything except `/`, sign-in/up, `/onboarding`, `/comment(.*)`, `/api/top-events`, `/api/submit-offer`. No role checks. `UserContext` redirects to `/onboarding` until completed, handles bans, posts tracking and referral on first load.
- **Socket:** connects only when signed in; listens for `notification` (kept in localStorage, max 50), `rewards:points_earned`, and `comment:*` in event rooms.
- **Browser scripts:** GTM `GTM-TVWDXGG2`, Microsoft Clarity, an eshkol redirect interceptor for `<a geid=...>`, PostHog (proxied through `/ingest` rewrites to the EU cloud; session recording with masked inputs; identifies from `ph_did`).
- **Affiliate:** Caliente (`NEXT_PUBLIC_CALIENTE_BASE_URL`) and Winner (`NEXT_PUBLIC_WINNER_TRACKING_URL`) links with `var1`/`var2`/`area`.
- **Locale:** Mexico hard-coded: `lang="es"`, `es_MX`, `es-MX` dates, "MXN" in copy, money formatted `en-US` with `$`. Browser time zone saved to `user.timeZone` at onboarding.

### laneta-lp-dev (landing)

- Same stack as the client (same package name `"laneta"`), no socket. Routes: `/`, `/sign-in`, `/sign-up`; no route handlers, no backend calls.
- **Handoff:** CTAs link to `${NEXT_PUBLIC_APP_URL}/sign-up` / `/sign-in`, so sign-up happens on the client domain. `var1`/`var2` are captured into localStorage and appended to outbound links; `ph_did` (PostHog distinct id) is appended for the app domain so the client can stitch the session.
- Same GTM, Clarity, eshkol script and PostHog proxy. Pricing copy hard-coded in MXN.
- **Leftovers** copied from the client: middleware entries, Clerk redirects to `/onboarding` and `/dashboard`, and a `UserContext` call to `/api/user/me` — none of which exist in this app.

### laneta-admin-main (back office)

- Next 14.2.35, React 18, App Router in `app/`. Clerk v6, React Query v5 (staleTime 30 s), axios, socket.io-client, shadcn (new-york/slate), recharts, Monaco editor. English UI, no analytics scripts.
- **Routes** (`app/(dashboard)/`): `/`, `/users`, `/users/[id]`, `/segments`, `/campaigns`, `/campaigns/new`, `/campaigns/[id]`, `/campaigns/[id]/edit`, `/campaigns/templates`, `/emails`, `/notifications`, `/hot-games`, `/comments`, `/support`, `/support/[id]`, `/rewards`, `/reports`, `/reports/[id]`, `/reports/builder`, `/audit-log`, `/system`; plus `/sign-in`.
- **Auth:** middleware only requires sign-in. The admin check is done by calling `GET /api/admin/stats`; a failure shows "Access Denied". So roles are enforced by the server only.
- **Backend:** `lib/api.ts` axios client on `NEXT_PUBLIC_API_URL` with the Clerk Bearer token. Socket on `NEXT_PUBLIC_SOCKET_URL`, emits `join:admin`, listens for 12 admin events and invalidates React Query caches / shows toasts.

## External services

| Service | Used by | For | Inbound |
|---|---|---|---|
| Clerk | all apps, server | Auth, user sync | Webhook (Svix) |
| Caliente | server, bot | XML odds feed; affiliate links | — |
| Genius | server | Affiliate signup / first-deposit postbacks | GET postbacks |
| Winner | client, bot | Affiliate links; fake competitor odds in server | — |
| Resend | server | All user email; inbound support email | Webhook (Svix) |
| QStash | server | 24 h delayed testimonial email | Signed callback |
| Tremendous | server | Gift-card payouts | Webhook (HMAC) |
| OpenAI | server | Comment moderation, NL reports | — |
| Perplexity | server | Top-events ranking | — |
| PostHog | client, LP, server, bot | Analytics, exceptions | — |
| GTM / Microsoft Clarity | client, LP | Tags, session analytics | — |
| Telegram | bot | Bot API | Webhook (prod) |
| Gmail SMTP | server | Production error alert emails | — |

## Configuration (env var names)

| Service | Variables |
|---|---|
| Server: core | `NODE_ENV`, `PORT`, `LOG_LEVEL`, `ALLOWED_ORIGINS`, `DATABASE_URL`, `REDIS_URL` / `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB` |
| Server: auth | `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_WEBHOOK_SECRET`, `INTERNAL_API_KEY`, `SERVER_API_KEY`, `UNSUBSCRIBE_SECRET`, `JWT_SECRET` |
| Server: email | `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `EMAIL_LOGO_URL`, `FOUNDER_*`, `EMAIL_ADMIN`, `EMAIL_PASSWORD`, `ERROR_RECIPIENTS`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` |
| Server: integrations | `OPENAI_API_KEY`, `PERPLEXITY_API_KEY`, `POSTHOG_API_KEY`, `POSTHOG_HOST`, `CALIENTE_BASE_URL`, `CALIENTE_AFFILIATE_URL`, `ORGANIC_URL`, `GENIUS_POSTBACK_SECRET`, `TREMENDOUS_*` (9 vars) |
| Server: URLs | `API_BASE_URL`, `APP_BASE_URL`, `BASE_URL`, `CLIENT_URL` |
| Bot | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_PATH_SECRET`, `TELEGRAM_WEBHOOK_HEADER_SECRET`, `BOT_PUBLIC_URL`, `BOT_AREA_SECRET`, `BOT_MODE`, `CALIENTE_AFFILIATE_URL`, `WINNER_TRACKING_URL` |
| Client | `NEXT_PUBLIC_CALIENTE_API_URL`, `NEXT_PUBLIC_CALIENTE_BASE_URL`, `NEXT_PUBLIC_WINNER_TRACKING_URL`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`, `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_LA_NETA_ORGANIC_*`, Clerk vars |
| LP | `NEXT_PUBLIC_APP_URL`, PostHog and Clerk vars |
| Admin | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL`, Clerk vars |

The same backend URL has three different names across the frontends; all fall back to `localhost:3002`.

## Known issues and risks

| Issue | Where | Impact |
|---|---|---|
| Socket token not verified | `services/socketService.js:39` | Anyone can connect as any `clerkId` and receive that user's events |
| `POST /api/top-events/populate` has no auth | `routes/topEvents.js:54` | Anyone can trigger a paid Perplexity run (limited to 2/h per IP) |
| Genius postbacks unverified when the secret is unset | `routes/geniusWebhooks.js` | Forged postbacks could award points |
| Internal API key grants superadmin | `middleware/internalApiKey.js` | One leaked key bypasses all admin auth |
| Rate limits fail open | `middleware/rateLimiter.js` | No limits when Redis is down |
| Crons and workers in the API process | `server.js` | Can't scale the API horizontally; a deploy interrupts jobs and sockets |
| No Socket.io adapter | `services/socketService.js` | Single instance only |
| `comment:liked` sent to room `comments:*` | `routes/comments.js:285` | Live like updates never arrive |
| `/event/:eventId/odds` shadowed by `/:sportCode/:sbTypeId` | `routes/sports.js` | Route order bug |
| Seeds run on every boot | `server.js` | Slower boots; seed changes overwrite live data |
| Incomplete graceful shutdown | `server.js` | 2 schedulers, moderation worker and Redis not closed |
| Bot imports server internals | `telegram-bot/src/shared/index.ts` | The two can't be deployed or versioned independently in practice |
| No CI, no Dockerfile for server/admin, Node unpinned | repos | Builds depend on Railway auto-detection; migrations run at build time |
| Mexico hard-coded | client, LP, schedulers (`America/Mexico_City`), Tremendous (MXN) | Blocks other markets |
| Unsubscribe secret falls back to a hard-coded string | `routes/unsubscribe.js` | Forgeable tokens if env vars are unset |
| Dead / stale code | `responseCacheWarmer` reference, SSR of `../client/dist`, LP leftovers, unused Telegram models, `submit-offer` stub | Confusion during migration |

## Current → target

| Today | Target ([target-architecture.md](target-architecture.md)) |
|---|---|
| `laneta-lp-dev` + `laneta-client-main` (two domains) | `apps/client` with a `(marketing)` route group, one session |
| `laneta-admin-main` | `apps/admin` |
| Express routes in `laneta-server` | `apps/api` (Next.js route handlers + `withAuth`/`withRole`/`withRateLimit`/`withApiKey`/`withErrors`) |
| Socket.io, crons and BullMQ inside the API process | `apps/worker`, 1 replica, Socket.io with Redis adapter and Clerk-verified sockets |
| `telegram-bot` importing server files | `apps/telegram-bot` importing `@laneta/core` / `@laneta/db` |
| `services/*` | `@laneta/core` |
| `prisma/` + `configs/prisma.js` | `@laneta/db` |
| Gmail SMTP error emails | Sentry |
| QStash testimonial delay | BullMQ delayed job |
| Hard-coded Mexico (`America/Mexico_City`, MXN, `es-MX`) | `@laneta/markets` |
| Caliente feed in core services | Sportsbook adapters per book |
| No CI | GitHub Actions (turbo lint/test) gating deploys, nightly backups to R2 |
