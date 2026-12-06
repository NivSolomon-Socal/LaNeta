# La Neta Target Architecture

One TypeScript monorepo built from `laneta-server`, `laneta-admin`, `laneta-client` and `laneta-lp`. Every app deploys as its own Railway service.

Source of truth: the [La Neta Target Architecture diagram](https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z). This file is a Markdown copy of it, so it can be read and reviewed on GitHub. When the diagram changes, re-sync this file with `/architecture target`; don't edit it by hand to describe code.

- What exists in the repo today: [current-architecture.md](current-architecture.md), updated by `/architecture` after every feature. Where the code knowingly differs from this target (for example, `db-changes` dropped `Report`, `SupportTicket` and `SupportMessage`), that file records it under "Gaps against the target".
- The old system being migrated: [legacy-architecture.md](legacy-architecture.md).
- Version numbers here (e.g. Next.js 14) come from the diagram and aren't binding; see `CLAUDE.md`.

## Overview

The API and the worker are thin layers over the same `@laneta/core`. Request/response work goes to Next.js route handlers. Sockets, cron jobs and queue consumers stay in one always-on Node process. Sportsbooks connect through one adapter per book, so adding a book doesn't touch the apps.

Support: the Chatbase widget loads in the client with an identity token signed by `/api/support/*`. Chatbase calls back for user lookups and escalations, and escalations become SupportTickets in admin `/support`.

```mermaid
flowchart TB
  subgraph actors[Actors]
    V[Visitors]
    P[Players signed in]
    A[Admins / ops]
    T[Telegram users]
  end

  CF[Cloudflare<br/>DNS · CDN · WAF · DDoS<br/>/api/webhooks/* skips WAF]

  V -- marketing --> CF
  P -- web app --> CF
  A -- back office --> CF

  subgraph railway[Railway · US East · production · staging · PR previews]
    subgraph repo[laneta/ · pnpm workspaces + Turborepo · TS]
      CLIENT[apps/client<br/>Next.js 14 · ×1 → N]
      ADMIN[apps/admin<br/>Next.js 14 · ×1]
      API[apps/api<br/>Next.js route handlers · ×1 → N]
      WORKER[apps/worker<br/>Node · always on · ×1 fixed]
      BOT[apps/telegram-bot<br/>Node · ×1 fixed]
      CORE[@laneta/core]
      DB[@laneta/db<br/>Prisma 7]
      TYPES[@laneta/types]
      MARKETS[@laneta/markets]
      UI[@laneta/ui]
      CONFIG[@laneta/config]
    end
    REDIS[(Redis<br/>noeviction · AOF)]
    PG[(PostgreSQL)]
  end

  CF --> CLIENT
  CF --> ADMIN
  T -- chat --> BOT

  CLIENT -- REST · Clerk JWT --> API
  ADMIN -- REST · Clerk JWT --> API
  CLIENT <-. Socket.io live events .-> WORKER
  ADMIN <-. Socket.io live events .-> WORKER

  API -- imports --> CORE
  WORKER -- imports --> CORE
  BOT -- Prisma client · shared schema --> DB
  CORE --> DB
  CORE -- cache · queues · publish events --> REDIS
  DB -- SQL --> PG
  REDIS -. socket events · pub/sub .-> WORKER

  CORE -- outbound SDK / HTTPS --> EXT[External services]
  BOT -- outbound --> EXT
  EXT -. signed webhooks + Chatbase actions .-> API

  PG --> R2[Cloudflare R2<br/>nightly pg_dump]
  GHA[GitHub Actions<br/>turbo lint · test] -- deploy main --> railway
```

### Layers (top to bottom)

| Layer | Contents |
|---|---|
| Actors | Visitors (marketing), Players (web app), Admins / ops (back office), Telegram users (chat → bot) |
| Edge | Cloudflare: DNS · CDN · WAF · DDoS. `/api/webhooks/*` skips the WAF |
| Apps / web | `apps/client`, `apps/admin` |
| Apps / runtimes | `apps/api`, `apps/worker`, `apps/telegram-bot` |
| Packages | `@laneta/core`, `@laneta/db`, `@laneta/types`, `@laneta/markets`, `@laneta/ui`, `@laneta/config` |
| Managed services (on Railway, not in the repo) | Redis, PostgreSQL |
| Ops (outside Railway) | Cloudflare R2, GitHub Actions, Sentry, Better Stack |
| External services | Clerk, Sportsbooks, Resend, QStash, Tremendous, Genius, Chatbase, OpenAI, Perplexity, PostHog, Telegram |

## Apps

### apps/client — Next.js 14 · TS · replicas ×1 → N

`laneta-client-main` + `laneta-lp-dev` merged · one login session · one domain per market.

| Route group | Routes |
|---|---|
| (marketing) | `/`, `/sign-in`, `/sign-up` |
| (app) | `/dashboard`, `/en-vivo`, `/event/[eventId]`, `/comment/[id]`, `/watchlist`, `/futbol`, `/baseball`, `/basketball`, `/americano`, `/tennis`, `/box`, `/rewards`, `/profile`, `/onboarding`, `/unsubscribe` |

Uses: Clerk · PostHog · Chatbase widget (app routes) · socket.io-client · dev `:3000`.

### apps/admin — Next.js 14 · TS · replicas ×1

From `laneta-admin-main` · 22 routes.

`/` overview, `/users/[id]`, `/campaigns/*`, `/segments`, `/emails`, `/reports/builder`, `/rewards`, `/comments`, `/hot-games`, `/notifications`, `/support/[id]`, `/audit-log`, `/system`.

Uses: Clerk · React Query · socket.io-client · `:3001`.

### apps/api — Next.js route handlers · TS · replicas ×1 → N

Replaces Express `server.js` · 18 route files.

| User & public | Admin · roleAuth | Webhooks · signed |
|---|---|---|
| `/api/sports` | `/api/admin` | `/api/webhooks/clerk` |
| `/api/top-events` | `/api/admin/reports/custom` | `/api/webhooks/resend` |
| `/api/user` | `/api/admin/rewards` | `/api/webhooks/qstash` |
| `/api/watchlist` | `/api/admin/campaigns` | `/api/webhooks/tremendous` |
| `/api/rewards` | `/api/admin/segments` | `/api/webhooks/genius` |
| `/api/comments` | `/api/admin/email-templates` | `/api/webhooks/chatbase` |
| `/api/unsubscribe` | | |
| `/api/support/*` | | |

Per-route wrappers, Node runtime (not edge middleware): `withAuth` · `withRole` · `withRateLimit` · `withApiKey` · `withErrors`.

### apps/worker — Node · TS · always on · replicas ×1 fixed

Long-running work that route handlers can't host.

- **Socket.io** (Clerk-verified, Redis adapter): comment threads · rewards · admin alerts
- **node-cron schedulers**: campaign (every min) · oddsWatchlist (*/30 min) · topEvents (Mon+Thu 09:00) · tremendousStuck (*/30) · digest (Mon 09:00)
- **BullMQ consumers**: emailWorker · moderationQueue
- **1 replica**: cron must never run twice

### apps/telegram-bot — Node · TS · `:3003` · replicas ×1 fixed

From `server/telegram-bot`.

- Mode: longpoll (dev), webhook (prod)
- Modules: commands · callbacks · i18n · channel posts · watchlist alerts
- Uses the Prisma client / shared schema from `@laneta/db`

## Packages

### @laneta/core — business logic · TS

From `server/services/*`. Imported by `apps/api` and `apps/worker`.

| | | | |
|---|---|---|---|
| email · templates | campaigns · segments | rewards · referrals | tremendous orders |
| reports · NL gen | topEvents · AI picks | comments · moderation | affiliate per book |
| cacheService | sportsbook adapters | support · Chatbase | notifications · audit |

### @laneta/db — Prisma 7

pg adapter · migrations · 37 models. Examples: User, Subscription, EmailLog, Campaign, Segment, Report, SupportTicket, Comment, RewardTask, TremendousOrder, Telegram* (7 models).

### @laneta/types — API contracts

Request / response and socket event types. Used by api · client · admin.

### @laneta/markets — per-market config

Locale · currency · time zone · odds · quiet hours · books. Used by all apps. See [Global sportsbook support](#global-sportsbook-support).

### @laneta/ui — shared components

Used by client · admin.

### @laneta/config

tsconfig · eslint · tailwind · Node 22.

## Data

| Store | Settings | Used for |
|---|---|---|
| Redis | `noeviction` · AOF | cache · BullMQ · socket pub/sub |
| PostgreSQL | pg | daily backups · same region |

Both are managed services on Railway, not in the repo.

### Live event path

`apps/api` → `@laneta/core` → Redis pub/sub → `apps/worker` → Socket.io → browsers.

### Support flow (Chatbase)

1. The Chatbase widget loads on `apps/client` app routes, after `POST /api/support/identity` signs an identity token for the signed-in user.
2. Chatbase calls back with custom actions (`POST /api/support/actions/:name`, checked with a shared Chatbase secret) for user lookups such as points balance or claim status.
3. Escalations arrive at `POST /api/webhooks/chatbase`, become a `SupportTicket`, and publish `support:new_message` to admins.
4. Admins answer them in `apps/admin` `/support` · `/support/[id]`.

## External services

Core and the bot make outbound SDK / HTTPS calls. Six services send signed webhooks or actions back to `apps/api`.

| Service | Purpose | Inbound webhook |
|---|---|---|
| Clerk | auth · users · JWT verify | yes |
| Sportsbooks | odds feeds · affiliate links | no |
| Resend | transactional + campaign email | yes |
| QStash | scheduled deliveries | yes |
| Tremendous | reward payouts · gift cards | yes |
| Genius | affiliate postbacks only (no outbound calls) | yes |
| Chatbase | AI support agent · widget in client | yes (+ actions) |
| OpenAI | moderation · NL reports | no |
| Perplexity | top-events research | no |
| PostHog | analytics · browser + server | no |
| Telegram | Bot API · updates · sends | no |

## Ops (outside Railway)

| Tool | Role |
|---|---|
| Cloudflare R2 | nightly `pg_dump` · exit-door backup |
| GitHub Actions | `turbo lint` · test · gates deploys (deploy `main`) |
| Sentry | errors · traces · all apps |
| Better Stack | uptime checks · `GET /health` |

## Routes

Access levels: **Public**, **Signed in** (Clerk), **Admin role**, **Signed webhook**, **Internal API key**, **Signed link token**, **Clerk-verified socket**.

### Client pages (`apps/client`)

| Path | Title | Access | What it does | Calls | Moves from |
|---|---|---|---|---|---|
| `/` | Landing page | Public | Marketing home page. Explains the product and sends visitors to sign-up. Static, so Cloudflare caches it. | — | `laneta-lp-dev` · `src/app/page.tsx` |
| `/sign-in` | Sign in | Public | Clerk sign-in. Signed-in users continue to `/dashboard`. One session cookie for marketing and app. | — | both frontends (merged) |
| `/sign-up` | Sign up | Public | Clerk sign-up. Clerk sends `user.created` to the Clerk webhook, which creates the User row. Browser continues to `/onboarding`. | `POST /api/webhooks/clerk` | both frontends (merged) |
| `/terms-of-use` · `/privacy-policy` | Legal pages | Public | Static legal text; per-market copy from locale files. | — | `laneta-client-main` |
| `/dashboard` | Dashboard | Signed in | This week's top events with odds, picked by the topEvents scheduler. | `GET /api/top-events?days&odds`, `GET /api/rewards/progress` | `app/dashboard` |
| `/en-vivo` | Live now | Signed in | Events in play across all sports, with current odds. | `GET /api/sports/:sportCode`, `GET /api/sports/match-markets/:sportCode` | `app/en-vivo` |
| `/futbol` · `/baseball` · `/basketball` · `/americano` · `/tennis` · `/box` | Sport pages | Signed in | Upcoming events and markets per sport. Market config decides which sports appear and slug translations. | `GET /api/sports/list`, `GET /api/sports/:sportCode`, `GET /api/sports/match-markets/:sportCode` | `app/<sport>` |
| `/event/[eventId]` | Event detail | Signed in | All markets and odds for one event, comment thread, add-to-watchlist. Joins the event's comment room. | sports event markets/odds, `GET /api/events/:eventId/comments`, `POST /api/watchlist`; socket `join:comments` | `app/event/[eventId]` |
| `/comment/[id]` | Comment thread | Signed in | A comment with replies; like, reply, report. | `GET /api/comments/:id`, `.../replies`, `POST .../like`, `POST .../report` | `app/comment/[id]` |
| `/watchlist` | Watchlist | Signed in | Tracked selections; oddsWatchlist checks every 30 min and alerts on odds changes. | `GET/PATCH/DELETE /api/watchlist...` | `app/watchlist` |
| `/rewards` | Rewards | Signed in | Points, tasks, reward stations, referrals. Claiming a station creates a Tremendous order that admins approve. | `/api/rewards/*` (tasks, progress, claim, referral, social-follow, telegram-join) | `app/rewards` |
| `/profile` | Profile | Signed in | Name, contact, time zone, email preferences. Time zone drives local-time sends. | `GET/PATCH /api/user/me`, `GET /api/rewards/progress` | `app/profile` |
| `/onboarding` | Onboarding | Signed in | First-run: betting budget, time to spend, time zone, alerts, email preferences. | `POST /api/user/onboarding` | `app/onboarding` |
| `/unsubscribe` | Unsubscribe | Signed link token | From every email's footer; signed token, no sign-in needed. | `POST /api/unsubscribe` | `app/unsubscribe` |
| Chatbase widget *(planned)* | Support chat | Signed in | Loads on app routes after getting a signed identity token. | `POST /api/support/identity` | new |

### Admin pages (`apps/admin`)

All pages except `/sign-in` require the admin role.

| Path | Title | What it does | Live events | Models |
|---|---|---|---|---|
| `/sign-in` | Admin sign in | Clerk sign-in (public). | — | — |
| `/` | Overview | Signups, active users, emails, rewards, calculated live. | `user:created`, `audit:action` | User |
| `/users` · `/users/[id]` | Users | Search, profile, change role, ban/delete, email preferences. | — | User, UserPreferences, AuditLog |
| `/campaigns` · `/new` · `/[id]` · `/[id]/edit` | Campaigns | Multi-step email campaigns: preview audience, test, send now or schedule; per-recipient local hour with markets. | `campaign:progress` | Campaign, CampaignStep, CampaignRecipient |
| `/campaigns/templates` | Email templates | Override/reset system email copy. | — | EmailTemplate |
| `/segments` | Segments | Saved audiences used as campaign targets; counts refresh on demand. | `segment:updated` | Segment |
| `/emails` | Email log | Resend delivery stats and logs, test sends, suppression list. | `email:delivered` | EmailLog |
| `/reports` · `/reports/[id]` · `/reports/builder` | Reports | Generated reports + NL-to-query builder (OpenAI) with export. | `report:generated` | Report |
| `/rewards` | Rewards admin | Approve/reject claims, Tremendous orders, webhook replay, stations/tasks, funding balance. | `tremendous:order:updated` | TremendousOrder, RewardStation, RewardTask, UserPostSubmission |
| `/comments` | Comment moderation | Flagged/reported comments, bans, banned words; OpenAI pre-screening. | — | Comment, CommentReport, CommentBan, BannedWord |
| `/hot-games` | Hot games | Review AI-picked top events, trigger refresh. | `hotgames:updated` | — |
| `/notifications` | Notifications | See who's online, broadcast in-app notifications. | `notification` | — |
| `/support` · `/support/[id]` | Support tickets | Inbox of Chatbase escalations; reply and close. | `support:new_message` | SupportTicket, SupportMessage |
| `/audit-log` | Audit log | Every admin action, who and when. | `audit:action` | AuditLog |
| `/system` | System health | DB, Redis, scheduler health, last run of each cron. | `scheduler:completed` | — |

### API (`apps/api`)

| Base path | Access | Purpose | Endpoints | Moves from |
|---|---|---|---|---|
| `/api/sports` | Public (IP rate-limited) | Events, markets, odds from sportsbook adapters, cached in Redis. Rename client env `NEXT_PUBLIC_CALIENTE_API_URL` → neutral `API_URL`. | `GET /list`, `/market-types/:sportCode`, `/odds-types/:sportCode`, `/match-markets/:sportCode`, `/:sportCode`, `/:sportCode/:sbTypeId`, `/event/:eventId/markets`, `/event/:eventId/odds` | `routes/sports.js` |
| `/api/top-events` | Public read; internal key to populate | Week's top events with odds. | `GET /`, `POST /populate` (internal key) | `routes/topEvents.js` |
| `/api/user` | Signed in | Profile, onboarding, tracking IDs, alert toggle, subscription. | `GET /me`, `PATCH /me`, `PATCH /tracking`, `POST /onboarding`, `POST /alerts/toggle`, `GET /subscription` | `routes/user.js` |
| `/api/watchlist` | Signed in | Add/update/remove tracked selections. | `GET /`, `POST /`, `PATCH /:eventId/:selectionName`, `DELETE /:eventId/:selectionName` | `routes/watchlist.js` |
| `/api/rewards` | Signed in | Points, tasks, claims, referrals, social tasks. Publishes `rewards:points_earned`. | `GET /tasks`, `/my-points`, `/progress`, `POST /stations/:id/claim`, `GET /referral`, `POST /apply-referral`, `/feedback`, `/social-follow`, `GET/POST /upload-post`, `POST /telegram-join` | `routes/rewards.js` |
| `/api/comments` · `/api/events/:eventId/comments` | Signed in | Post, like, reply, report. New comments go through moderation queue; changes published to event room. | `GET /events/:eventId/comments`, `GET /comments/:id`, `/comments/:id/replies`, `POST /comments`, `DELETE /comments/:id`, `POST /comments/:id/like`, `/comments/:id/report` | `routes/comments.js` |
| `/api/unsubscribe` | Signed link token | One-click unsubscribe, verified with `UNSUBSCRIBE_SECRET`. | `POST /` | `routes/unsubscribe.js` |
| `/api/support/*` *(planned)* | Signed in / Chatbase secret | Signs Chatbase identity token; answers Chatbase custom actions (points balance, claim status). | `POST /identity`, `POST /actions/:name` | new |
| `/api/admin` | Admin | Users, stats, email logs, hot games, notifications, reports, support tickets, comment moderation. Largest file (~2,000 lines): split by area during the move. | 41 endpoints (see below) | `routes/admin.js` |
| `/api/admin/campaigns` | Admin | Campaigns and steps: preview, test, send, schedule, cancel. Recipient-local sends compute `sendAt` per recipient. | 28 endpoints (see below) | `routes/adminCampaigns.js` |
| `/api/admin/segments` | Admin | Saved audience definitions and counts. | `GET /`, `POST /`, `POST /from-config`, `GET/PATCH/DELETE /:id`, `POST /:id/preview`, `POST /:id/refresh-count` | `routes/adminSegments.js` |
| `/api/admin/email-templates` | Admin | Read/override/reset system templates; per locale with markets. | `GET /`, `GET/PUT/DELETE /:type`, `POST /:type/reset` | `routes/adminEmailTemplates.js` |
| `/api/admin/reports/custom` | Admin | Builder schema, NL-to-query (OpenAI), run, export, saved reports. | `GET /schema`, `POST /nl`, `POST /`, `POST /export`, `GET /saved`, `POST /saved/:id/run`, `DELETE /saved/:id` | `routes/adminReportsCustom.js` |
| `/api/admin/rewards` | Admin | Claim approval, Tremendous orders and balance, stuck orders, webhook replay, stations, tasks, social claims, post submissions, manual bonuses. | 25 endpoints (see below) | `routes/adminRewards.js` |

<details>
<summary><code>/api/admin</code> endpoints</summary>

`GET /stats`, `GET /search`, `GET /system/health`, `GET /users`, `GET /users/:id`, `PATCH /users/:id/role`, `PATCH /users/:id/ban`, `PATCH /users/:id/preferences`, `DELETE /users/:id`, `GET /segments`, `GET /segments/:segment`, `GET /email/stats`, `GET /email/logs`, `POST /email/test`, `POST /email/suppress`, `GET /hot-games`, `POST /hot-games/trigger`, `GET /watchlist/stats`, `GET /watchlist/items`, `GET /notifications/online-users`, `POST /notifications/broadcast`, `GET /audit-log`, `GET /reports`, `GET /reports/:id`, `POST /reports/generate`, `GET /support/tickets`, `POST /support/tickets`, `GET /support/tickets/:id`, `POST /support/tickets/:id/reply`, `PATCH /support/tickets/:id/status`, `GET /support/count`, `GET /comments/all`, `GET /comments/reports`, `GET /comments/flagged`, `GET /comments/stats`, `PATCH /comments/:id/status`, `POST /comments/ban`, `DELETE /comments/ban/:userId`, `GET /banned-words`, `POST /banned-words`, `DELETE /banned-words/:id`
</details>

<details>
<summary><code>/api/admin/campaigns</code> endpoints</summary>

`GET /`, `POST /`, `GET /templates/list`, `POST /from-template`, `GET /:id`, `PATCH /:id`, `DELETE /:id`, `POST /audience/preview`, `POST /:id/preview`, `POST /:id/test`, `POST /:id/send`, `POST /:id/schedule`, `POST /:id/unschedule`, `POST /:id/cancel`, `GET /:id/recipients`, `GET /:id/stats`, `GET /:id/steps`, `POST /:id/steps`, `GET /:id/steps/:stepId`, `PATCH /:id/steps/:stepId`, `DELETE /:id/steps/:stepId`, `POST /:id/steps/reorder`, `POST /:id/steps/:stepId/preview`, `POST /:id/steps/:stepId/test`, `POST /:id/steps/:stepId/schedule`, `POST /:id/steps/:stepId/unschedule`, `POST /:id/steps/:stepId/send-now`, `POST /:id/steps/:stepId/cancel`
</details>

<details>
<summary><code>/api/admin/rewards</code> endpoints</summary>

`GET /tasks`, `PATCH /tasks/:id`, `GET /stations`, `POST /stations`, `PATCH /stations/:id`, `DELETE /stations/:id`, `GET /claims`, `POST /claims/:id/approve-claim`, `POST /claims/:id/approve-send`, `POST /claims/:id/reject`, `GET /claims/:id/order`, `PATCH /claims/:id/notes`, `POST /claims/:id/mark-delivered`, `POST /claims/:id/resync`, `GET /stuck-orders`, `GET /webhook-events`, `POST /webhook-events/:id/replay`, `GET /tremendous/balance`, `GET /social-claims`, `PATCH /social-claims/:id`, `GET /post-submissions`, `PATCH /post-submissions/:id`, `POST /bonus`, `GET /stats`, `GET /users`
</details>

### Webhooks (`apps/api`, signed)

| Path | Endpoints | What it does | Publishes | Moves from |
|---|---|---|---|---|
| `/api/webhooks/clerk` | `POST /` (raw body) | `user.created/updated/deleted`, verified with Svix signature (`CLERK_WEBHOOK_SECRET`). Creates/syncs User rows, notifies admins. | `user:created` | `routes/clerkWebhook.js` |
| `/api/webhooks/resend` | `POST /` (raw body) | Delivery, open, bounce, complaint events; updates email logs and suppression list. | `email:delivered` | `routes/resendWebhook.js` |
| `/api/webhooks/qstash` | `POST /` (raw body) | Delayed jobs, verified with QStash signing keys. Today: testimonial email 24 h after welcome. | — | `routes/qstashWebhook.js` |
| `/api/webhooks/tremendous` | `POST /` (raw body) | Gift-card order status changes; every event stored for replay. | `tremendous:order:updated` | `routes/tremendousWebhook.js` |
| `/api/webhooks/genius` | `GET /signup`, `GET /fd` | Affiliate postbacks for signups and first deposits, checked with `GENIUS_POSTBACK_SECRET`. If tied to one sportsbook deal, move into that book's adapter. | — | `routes/geniusWebhooks.js` |
| `/api/webhooks/chatbase` *(planned)* | `POST /` (raw body) | Conversation and escalation events; an escalation creates a SupportTicket and notifies admins. | `support:new_message` | new |

### Live events (`apps/worker`, Socket.io)

The API publishes through Redis pub/sub; the worker pushes to connected browsers.

| Event | Audience | Purpose | Published by |
|---|---|---|---|
| `comment:new` · `comment:liked` · `comment:deleted` | Client | Event comment room (`join:comments` / `leave:comments`) | `/api/comments` |
| `rewards:points_earned` | Client | Update header points badge | `/api/rewards` |
| `user:created` | Admin | New signups on overview | `/api/webhooks/clerk` |
| `campaign:progress` | Admin | Live send progress | worker (emailWorker) |
| `email:delivered` | Admin | Delivery stats | `/api/webhooks/resend` |
| `tremendous:order:updated` | Admin | Refresh rewards admin | `/api/webhooks/tremendous` |
| `support:new_message` | Admin | New / escalated tickets | `/api/webhooks/chatbase` |
| `segment:updated` | Admin | Refresh segment counts | `/api/admin/segments` |
| `report:generated` | Admin | Long-running report finished | `/api/admin` |
| `hotgames:updated` | Admin | Refresh hot-games list | worker (topEvents) |
| `scheduler:completed` | Admin | Cron runs on system page | worker |
| `audit:action` | Admin | Stream admin actions | any admin route |
| `notification` | Admin | General notifications + broadcasts | `/api/admin` |
| `watchlist:updated` | Admin | Watchlist activity stats | `/api/watchlist` |

## Scheduled tasks

Everything that runs on a timer, a delay or a queue. Cron jobs live in the worker, which runs as exactly one copy so nothing runs twice. Times are Mexico City today and move to each market's time zone.

| Type | Task | Schedule | Runs in | What it does | Reads / writes | Planned change |
|---|---|---|---|---|---|---|
| Cron | Campaign steps | Every minute | worker · node-cron | Picks up due campaign steps, builds recipient list, queues emails. One failing step doesn't block others. | Campaign · CampaignStep · CampaignRecipient → email queue | Per-recipient `sendAt` at local time, outside quiet hours |
| Cron | Odds watchlist | Every 30 min | worker · node-cron | Fetches odds for watched events, snapshots and compares. Alerts live if online, batched email if offline. Prunes old snapshots (48/event) and expired items. | OddsSnapshot · WatchlistItem → socket alert, email | Fetch through each market's sportsbook adapter |
| Cron | Top events | Mon & Thu 09:00 | worker · node-cron | Collects upcoming events, adds odds, AI (OpenAI, Perplexity) picks the week's hot games. | Hot-games cache → `hotgames:updated` | One run per market, in market time zone |
| Cron | Stuck Tremendous orders | Every 30 min | worker · node-cron | Re-syncs orders with no recent webhook (creating > 5 min, approved > 15 min, awaiting approval > 24 h). | TremendousOrder → `tremendous:order:updated` | Unchanged |
| Cron | Inactive-user suppression | Mon 09:00 | worker · node-cron | Turns off alerts for inactive users to protect email reputation. | UserPreferences · Subscription | Run per market, in market time zone |
| Delayed | Testimonial email | 24 h after welcome email | QStash → `/api/webhooks/qstash` | One-off follow-up email a day after signup. | EmailLog → Resend | Move to a BullMQ delayed job |
| Queue | Email sending | Continuous | worker · BullMQ | Sends queued emails via Resend. Concurrency 2, rate-limited. | EmailLog → Resend → `campaign:progress` | Unchanged |
| Queue | Comment moderation | Continuous | worker · BullMQ | Screens new comments with OpenAI before they go live. Concurrency 3. | Comment · CommentReport | Unchanged |
| Cron | Local-time tick *(planned)* | Hourly (UTC) | worker · node-cron | Finds users whose local time matches a target hour, for per-user jobs such as local-time digests. | User.timeZone | New |
| Ops | Database backup *(planned)* | Nightly | GitHub Actions → Cloudflare R2 | Dumps Postgres off Railway so data can be restored anywhere. | PostgreSQL → R2 | New |

## Why the worker is plain Node.js

Next.js answers requests. The worker runs everything that has to keep running.

- **Long-running work** — Sockets, 5 cron schedulers and queue consumers need a process that stays up. Next.js route handlers live for one request.
- **Exactly one replica** — The API scales freely. Crons inside it would run once per copy and send every campaign more than once.
- **Separate deploys** — An API deploy never cuts off a campaign send in progress or drops live sockets.
- **Contained failures** — A stuck job or memory leak in the worker can't slow down or crash the API.
- **Same shared code** — Written in TypeScript and imports the same `core`, `db` and `types` packages as the API.

## Deployment decisions

Start small on one platform and keep every piece movable.

- **Railway for apps and data** — Already in use. Monorepo-aware, runs always-on services, private network to Postgres and Redis, preview per PR. Cheap at low traffic.
- **Cloudflare in front** — Caching and attack protection. DNS is owned there, so changing hosts never means changing domains. Webhook paths skip the WAF; rate limits read `CF-Connecting-IP`.
- **One region: US East** — The Railway region closest to current users. Apps and database together keep queries fast.
- **Redis on Railway** — BullMQ polls constantly, which gets expensive on per-request pricing like Upstash. Set `noeviction` and AOF so queued jobs are never dropped.
- **Built to move** — Docker image per app, config in env vars, migrations in CI, nightly dumps to R2. Moving any piece is a config change.
- **Not Vercel or AWS yet** — Vercel can't host the worker and splits the stack. AWS costs weeks of setup the launch doesn't need.

### Growth path

1. Add API replicas
2. Split Socket.io into its own scalable service; cron stays at 1 replica
3. Managed Postgres with failover
4. Consider AWS

## Global sportsbook support

Every country-specific value lives in market config, not in code.

- **Market as a core concept** — `@laneta/markets` holds each market's language, text direction, currency, time zone, odds format, sportsbooks, sports and quiet hours. Data gets a `marketId`.
- **No hard-coded country values** — Every time zone, currency and locale comes from config. A new market is one config entry plus translations.
- **UTC storage, local sends** — Each recipient gets their own `sendAt`, moved out of quiet hours and blackouts. Per-user jobs run hourly in UTC; market jobs run in the market's time zone.
- **Language and layout** — next-intl with one message file per locale, right-to-left support, per-script fonts and localized emails.
- **Money and odds** — Integer minor units plus a currency code, formatted with `Intl`. Odds format and reward payouts set per market.
- **Adapters and domains** — One sportsbook adapter set and one domain per market. One deployment and one database to start.

### @laneta/markets package template

```
packages/markets/
├─ package.json
├─ src/
│  ├─ index.ts        # public API
│  ├─ types.ts        # MarketConfig
│  ├─ registry.ts     # getMarket(code)
│  ├─ markets/
│  │  ├─ _template.ts # copy to add
│  │  └─ <code>.ts    # one per market
│  ├─ time.ts         # toUserTime
│  │                  # nextAllowedSendTime
│  ├─ money.ts        # formatMoney
│  ├─ odds.ts         # formatOdds
│  └─ sportsbooks.ts  # adapter registry
├─ locales/
│  └─ <locale>.json   # UI + email copy
└─ test/
```

```ts
// src/types.ts
export interface MarketConfig {
  code: MarketCode;          // ISO country code
  locale: string;            // BCP 47, e.g. "xx-YY"
  dir: 'ltr' | 'rtl';
  currency: string;          // ISO 4217
  timeZone: string;          // IANA zone
  oddsFormat: 'american' | 'decimal' | 'fractional';
  domain: string;
  sportsbooks: SportsbookId[];   // adapters to load
  sports: SportSlug[];
  quietHours: { start: HHmm; end: HHmm };
  blackouts?: BlackoutRule[];   // holidays, weekly rest
  rewards: { provider: 'tremendous'; catalogCountry: string };
  legal: { minAge: number; disclaimerKey: string };
}

// src/markets/_template.ts
export const market = {
  code: '<CODE>',
  locale: '<locale>',
  dir: 'ltr',
  currency: '<CUR>',
  timeZone: '<Area/City>',
  oddsFormat: 'decimal',
  domain: '<domain>',
  sportsbooks: ['<adapter-id>'],
  sports: ['<sport>'],
  quietHours: { start: '22:00', end: '08:00' },
  rewards: { provider: 'tremendous', catalogCountry: '<CODE>' },
  legal: { minAge: 18, disclaimerKey: 'legal.<code>' },
} satisfies MarketConfig;
```
