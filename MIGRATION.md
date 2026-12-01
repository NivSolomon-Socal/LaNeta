# Migration tracker

Progress of moving the 4 old repos (`../La Neta- Old/`) into this monorepo. `/migrate` updates a row when a functionality gets a branch, and `/verify` marks it `merged` after it lands on `main`. `/next` reads this file to pick what comes next.

**Status values:**
- `todo`: not started
- `branch`: work exists on a branch
- `pr`: a pull request is open
- `merged`: merged into `main`, with the full suite green
- `deferred`: intentionally left for later

## Foundation

| Functionality | Status | Branch / PR | Notes |
|---|---|---|---|
| Monorepo + Next.js api scaffold | pr | `nextjs-server` #1 | |
| Postgres + Prisma 7 (`@laneta/db`) | pr | `db` #2 (on nextjs-server) | Full old schema plus migrations; test DB global setup |
| Claude workflow (skills, agent, tracker) | branch | `claude-workflow` (on nextjs-server) | |
| Shared route wrappers: `withRole`, `withRateLimit`, `withApiKey`, `withErrors` | todo | | Only `withAuth` exists. Admin routes need `withRole`. |
| `packages/types`, `packages/markets`, `packages/ui`, `packages/config` | todo | | Create each one when a functionality first needs it. |
| Sentry error reporting | todo | | Replaces the old SMTP error emails. |

## Player API (`laneta-server/routes`)

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Auth + Clerk webhook | `GET /api/user/me`, `POST /api/webhooks/clerk` | pr | `auth` #3 (on db) | |
| Onboarding | `POST /api/user/onboarding` | pr | `onboarding` #5 (on auth) | Phone number is now required. The PostHog event is deferred. |
| User profile | `PATCH /api/user/me`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription` | branch | `user-profile` (on onboarding, not pushed) | |
| Rewards (player) | `routes/rewards.js`: 11 routes: tasks, my-points, progress, stations claim, referral, apply-referral, feedback, social-follow, upload-post, telegram-join | todo | | Depends on auth. Probably split into 2 branches. |
| Watchlist | `routes/watchlist.js`: 4 routes, `GET/POST /`, `PATCH/DELETE /:eventId/:selectionName` | todo | | Works with the odds watchlist scheduler (worker). |
| Comments | `routes/comments.js`: 7 routes, mounted on `/api` | todo | | Includes reports and likes. |
| Sports / odds | `routes/sports.js`: 8 routes | todo | | Uses cache (Redis) and the Caliente API. |
| Top events | `routes/topEvents.js`: 2 routes | todo | | Paired with `topEventsScheduler` (worker). |
| Unsubscribe | `routes/unsubscribe.js`: 1 route | todo | | Email preferences. |

## Webhooks

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Resend | `POST /api/webhooks/resend` | todo | | Moves with email. |
| QStash | `POST /api/webhooks/qstash` | todo | | |
| Tremendous | `POST /api/webhooks/tremendous` | todo | | Moves with rewards payouts. |
| Genius | `routes/geniusWebhooks.js`: 2 routes | todo | | |

## Admin API (`routes/admin*.js`, about 115 routes)

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Admin core (users, stats, audit log) | `routes/admin.js`: 42 routes | todo | | Needs `withRole`. Split it up. |
| Admin rewards | `routes/adminRewards.js`: 25 routes | todo | | |
| Campaigns | `routes/adminCampaigns.js`: 28 routes | todo | | Depends on email and segments. |
| Segments | `routes/adminSegments.js`: 8 routes | todo | | |
| Email templates | `routes/adminEmailTemplates.js`: 5 routes | todo | | |
| Custom reports | `routes/adminReportsCustom.js`: 7 routes | todo | | |

## Background work → `apps/worker`

| Functionality | Old code | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Worker app scaffold (Socket.io + Redis adapter, node-cron, BullMQ) | `services/socketService.js`, `services/scheduler/*` | todo | | |
| Email (Resend) + queue | `services/email/*` | todo | | No SMTP. |
| Schedulers | `campaignScheduler`, `dailyStatsSnapshot`, `digestScheduler`, `oddsWatchlistScheduler`, `topEventsScheduler`, `tremendousStuckOrderScheduler` | todo | | Port each one with the functionality it serves. |

## Other apps

| Functionality | Old repo | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Telegram bot | `laneta-server/telegram-bot` | todo | | `apps/telegram-bot`, Node. |
| Player app | `laneta-client-main` | todo | | `apps/client` |
| Landing pages | `laneta-lp-dev` | todo | | Route group inside `apps/client`. |
| Admin back office | `laneta-admin-main` | todo | | `apps/admin` |
