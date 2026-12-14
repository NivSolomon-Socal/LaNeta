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
| Monorepo + Next.js api scaffold | merged | `nextjs-server` #1 | Full suite green on `main` (2026-12-02). |
| Postgres + Prisma 7 (`@laneta/db`) | merged | `db` #2 | Full old schema plus migrations; test DB global setup. Full suite green on `main` (2026-12-02). |
| Schema changes: remove admin reports, support tickets; points and price to decimals | merged | `db-changes` #18 | Drops 3 tables and 3 enums; `Campaign`, `CampaignStep` and `CampaignRecipient` stay. Points `Decimal(12,2)`, price `Decimal(10,2)`; `amountToBet` waits for #3/#7. `User.status` (`ACTIVE`/`DELETED`) for soft delete; the delete logic follows after #3. Foreign keys on `TremendousOrder` user/admin ids and `TelegramUser.userId`; `User.email` is `citext`, unique among `ACTIVE` users only (a deleted user keeps their email): every query by email must filter on `status`. |
| Claude workflow (skills, agent, tracker) | merged | `claude-workflow` #6 | |
| Build log (`/build-log` skill + `docs/build-log/`) | merged | `build-log` #14 | Follow-up #15 (open) updates the log after #13. |
| Redis (`@laneta/redis`, rate limits, Redis health) | merged | `redis` #8 | Per-IP limits on `/api/*`; the per-user limit on `PATCH /api/user/me` follows once #7 is on `main`. |
| Shared route wrappers: `withRole`, `withRateLimit`, `withApiKey`, `withErrors` | todo | | None are on `main` yet. `withAuth`, `withRole` and `withApiKey` come with `auth` #3, `withRateLimit` with `redis` #8. `withErrors` isn't started. |
| `packages/types`, `packages/markets`, `packages/ui`, `packages/config` | todo | | Create each one when a functionality first needs it. `packages/types` exists on `worker` with the socket contracts only. |
| Sentry error reporting | todo | | Replaces the old SMTP error emails. |

## Player API (`laneta-server/routes`)

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Auth + Clerk webhook | `GET /api/user/me`, `POST /api/webhooks/clerk` | merged | `auth` #3 | Targets `main` (retargeted 2026-12-02 after `db` merged). |
| User soft delete | `POST /api/webhooks/clerk` `user.deleted` | merged | `user-soft-delete` #21 | The row is kept as `DELETED` with name, email, phone number, time zone and other details; their comments are kept as `removed` (other users' replies under them stay); everything else the user owns in other tables is deleted; onboarding is reset. Tremendous orders, audit logs, campaigns and segments are kept. |
| Clerk webhook event order | `POST /api/webhooks/clerk` `user.created`, `user.updated` | merged | `clerk-webhook-order` #24 | `user.created` and `user.updated` use the user Clerk has now, not the event payload, so a late or retried delivery can't write older data; a `user.updated` that arrives before a failed `user.created` is retried creates the row instead of being lost. Gone from Clerk → 200, no change; a brief Clerk 429 or 5xx is retried (3 tries, ~1.2s); still unreachable → 500 and Svix retries. One Clerk API call per event (more on retry); no schema change. |
| Onboarding | `POST /api/user/onboarding` | merged | `onboarding` #20 (replaces #5, which was merged by mistake and undone on 2026-12-03) | Phone number is now required: `apps/client` must send `phoneNumber`. `amountToBet` is optional and defaults to 100 (also the database default and the `/me` fallback; was 0). A deleted user who signs up again with the same email starts onboarding over. The PostHog event is deferred. |
| User profile | `PATCH /api/user/me`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription` | merged | `user-profile` #7 | Up to date with `main` (2026-12-08). `PATCH /me` is limited to 10 requests a minute per user (laneta-server: per IP). A preferences row created here starts with `promotions` off (no recorded consent). `PATCH /me` accepts `phoneCountry` like onboarding. As in laneta-server, `timeZone` must be a string of 1–64 characters and `emailPreferences` ignores null, non-objects and unknown keys; an unknown time zone is dropped instead of stored. |
| Affiliate click fallback | `middleware/clerkAuth.js` → `services/affiliate/clickFallback.js` (`ensureUserTracking`) | deferred | | Decided 2026-12-03 to leave it out of `user-profile`. On any authenticated request from a user older than 30s with no `clickId` and no `network`, laneta-server fetched a billable organic click from `ORGANIC_URL` and saved it (per-process dedupe, PostHog event). Port it fire-and-forget (likely a worker job rather than inside `withAuth`), with a Redis-backed dedupe instead of the in-memory set. |
| Rewards (player) | `routes/rewards.js`: 11 routes: tasks, my-points, progress, stations claim, referral, apply-referral, feedback, social-follow, upload-post, telegram-join | todo | | Depends on auth. Probably split into 2 branches. Points are `Decimal(12,2)` (Prisma `Decimal`, not `number`): convert at the API edge. One core function is the only writer of points: it records the `PointTransaction` and updates `UserPoints.totalPoints` in one DB transaction. |
| Watchlist | `routes/watchlist.js`: 4 routes, `GET/POST /`, `PATCH/DELETE /:eventId/:selectionName` | branch | `watchlist` | Ported: `GET/POST /api/watchlist`, `PATCH/DELETE /api/watchlist/:eventId/:selectionName`, `@laneta/core/watchlist`. Fixed: the 10-item limit only stops new selections and holds under concurrent adds; adding again also updates `eventName` and `startTime`; selection names decoded once; limit counts upcoming events only and an event that has started can't be added; length, whitespace, `eventId` and `startTime` checks. CORS for `apps/api` is in this branch too (`ALLOWED_ORIGINS`). Not in this branch, they move with their own service: PostHog events (analytics); the odds-movement job and its email (done: check and email on `main` from `sports` #10, job from `worker` #34); the admin stats and items routes (`admin` #68); the Telegram `/watchlist` (`TelegramWatchlistItem`, `apps/telegram-bot`). |
| Watchlist odds-movement alerts | `services/scheduler/oddsWatchlistScheduler.js`, `emailService.sendOddsMovementEmail` | pr | `worker` #34 (the job; the check and the email are `main`'s, from `sports` #10) | `checkOddsWatchlist` and `sendOddsMovementEmail` in `@laneta/core/odds-watchlist`: notify at 0.15 absolute odds change or target crossing, email only offline users, snapshot and expired-item cleanup; the market compared is the sport's own (`mkt_sort`), since the sports service returns every market (fixed on `worker`). Deliberate differences: laneta-server's email never sent (undefined `API_BASE_URL`); float tolerance on the threshold. Wiring: see "Odds watchlist job". |
| Comments | `routes/comments.js`: 7 routes, mounted on `/api` | todo | | Includes reports and likes. |
| Sports / odds | `routes/sports.js`: 8 routes | pr | `sports` #10 (replaces closed #9) | Through the La Neta sports service with a vendor-agnostic provider layer. Redis cache with laneta-server's rules (180 s events/odds/markets, 900 s top events) and soonest-first events. The direct odds-feed client (laneta-server's own path), the top-events pipeline and `populate` came in with #66 (merged into `sports`). |
| Top events | `routes/topEvents.js`: 2 routes, `services/topEvents/*` | pr | `sports` #10 (`top-events` #66 merged into it) | `GET /api/top-events` is ported (`sports` #10). `POST /api/top-events/populate` is built (admin or API key, 10 a minute; laneta-server only rate-limited it). The pipeline is built in `@laneta/sports` with the feed, model and store injected: extraction, women's filter, AI ranking, odds, accumulation (3-7 days ahead, 10 a run) and the runner, so a vendor can be read from the odds feed itself (`SPORTS_FEED_VENDORS`). Admin side: `GET /api/admin/hot-games` is built; `POST /api/admin/hot-games/trigger` answers 501 until the worker is wired (`setHotGameAlertTrigger`). Still to do in `apps/worker`: the `0 9 * * 1,4` Mexico City cron, `onNewGames` = the hot-game alert email, `scheduler:completed` admin event. |
| Unsubscribe | `routes/unsubscribe.js`: 1 route | merged | `ResendWebhook&unsubscribeRoute` #55 (was `unsubscribeRoute` #54) | Email step 3. `POST /api/unsubscribe`, `unsubscribeUser` in `@laneta/core/email`; same token as laneta-server, so old links keep working. Turns off `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions` (`oddsAlerts` stays on, as before: decided by the user). Changes: deleted user 404, missing preferences row created (both were 500). The client `/unsubscribe` page moves with `apps/client`. |

## Webhooks

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Resend | `POST /api/webhooks/resend` | merged | `ResendWebhook&unsubscribeRoute` #55 (was `resend-webhook` #27) | Email step 2. `@laneta/core/email-events`. Statuses only move forward; first open/click kept; hard bounce (`Permanent`) or complaint turns off all email preferences (laneta-server never caught hard bounces). Unexpected errors 500. New env: `RESEND_WEBHOOK_SECRET`. Redis dedup by `svix-id` (409 while a delivery is still being handled). Deferred: campaign counters + admin sockets (campaigns/worker); dropped: inbound `email.received` (support tickets removed), `contact.unsubscribed` (dead in old code). |
| QStash | `POST /api/webhooks/qstash` | deferred | `email` | Not migrating: QStash only delayed the testimonial email by 24h; Resend `scheduledAt` replaces it. |
| Tremendous | `POST /api/webhooks/tremendous` | todo | | Moves with rewards payouts. |
| Genius | `routes/geniusWebhooks.js`: 2 routes | todo | | |

## Admin API (`routes/admin*.js`, about 115 routes)

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Admin core (users, stats, audit log) | `routes/admin.js`: 42 routes | todo | | Needs `withRole`. Split it up. Skip the support-ticket routes (and the inbound-email ticket code in `routes/resendWebhook.js`): `SupportTicket` / `SupportMessage` were removed in `db-changes`. |
| Admin rewards | `routes/adminRewards.js`: 25 routes | todo | | Bonus and revoke go through the same single points writer as player rewards. |
| Campaigns | `routes/adminCampaigns.js`: 28 routes | todo | | Depends on email and segments. `Campaign`, `CampaignStep` and `CampaignRecipient` stay in the schema. |
| Segments | `routes/adminSegments.js`: 8 routes | todo | | |
| Email templates | `routes/adminEmailTemplates.js`: 5 routes | todo | | |
| Custom reports | `routes/adminReportsCustom.js`: 7 routes | deferred | `db-changes` | Not migrating: `Report` table removed from the schema. |

## Background work → `apps/worker`

| Functionality | Old code | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Worker app scaffold: Socket.io + Redis adapter, cron and queue runners | `services/socketService.js`; the `start`/`stop`/`isRunning` plumbing of `services/scheduler/*`, `emailWorker.js`, `moderationQueue.js` | pr | `worker` #34 | `apps/worker`, `@laneta/core/realtime` (publish, presence, `getConnectionCount`), `@laneta/types` (socket events). Clerk-verified connections. Job runners: `registerCron`-style `createCronRunner` (Mexico City time, overlap skip, Redis lock across replicas, `runOnStart`) and `createQueueConsumers` (BullMQ 5); registry in `apps/worker/src/jobs/registry.ts` (the email consumer, hot-game alerts and odds watchlist are registered; see their rows). `/health` reports Redis and each job. Not yet: deploy config, callers (each moves with its own functionality), `onlineUsers`/`totalConnections` in admin stats. |
| Worker: the jobs themselves | `campaignScheduler`, `digestScheduler`, `tremendousStuckOrderScheduler`; comment-moderation consumer | todo | | Each one is a line in `apps/worker/src/jobs/registry.ts`, added by the branch that ports its functionality. `topEventsScheduler`: see Hot-game alerts. Not ported: `dailyStatsSnapshot` (removed with `DailyStats` and `TelegramDailyStats` by the user, 2026-12-09; `remove-daily-stats` #60, merged). |
| Hot-game alerts | `topEventsScheduler` (alert half), `notificationService.sendHotGameAlert`, `emailService.sendHotGameAlertBurst`, `hotGameAlertContent` | pr | `worker` #34 (merged in from `hot-game-alerts` on 2026-12-09) | Worker cron `0 9 * * 1,4` Mexico City (laneta-server's real schedule; its comments said twice daily) reads `GET /api/top-events` with `X-API-Key` (needs #10 live). New games: not alerted yet (Redis set `hot-games:alerted:<vendor>`), 3-7 UTC calendar days out, top 10 by score. Startup runs never email (the first one only records); a scheduled run alerts even if nothing was recorded yet. Email via `enqueueEmail({ batch })` to `ACTIVE` users with `alerts` + `sportsAlerts`; no dead-segment exclusion until Segments move. AI selection stays on the sports service. Scheduled only when worker `API_URL` is set (so #34 can deploy before #10); also needs `INTERNAL_API_KEY`, `UNSUBSCRIBE_SECRET`, `CLIENT_URL`. |
| Odds watchlist job | `oddsWatchlistScheduler`, `emailService.sendOddsMovementEmail`, `oddsMovementAlertContent`, `notificationService.notifyUser` (odds part) | pr | `worker` #34 (merged in from `odds-jobs` on 2026-12-09) | Worker cron `*/30 * * * *` Mexico City, only when `API_URL` is set: reads the watched selections (ACTIVE users), fetches odds from `GET /api/sports/event/:id/odds` (`sports` #10), snapshots them, alerts on a move of 0.15 or more or a crossed target: socket `notification` for online users, one email per offline user at most every 3 h (`ODDS_EMAIL_MIN_HOURS`; the moves in between are combined; `ODDS_MOVEMENT_EMAILS=off` pauses the emails). The check and the email are `main`'s `checkOddsWatchlist` and `sendOddsMovementEmail` (`sports` #10; the branch's own `runOddsWatchlist` was dropped when `main` was merged in, 2026-12-13); the job adds the presence check, the email limit (`apps/worker/src/jobs/odds-email-gate.ts`) and the all-events-failed check. laneta-server's odds email never worked (undeclared `API_BASE_URL`): it is sent here for the first time. Needs `watchlist` #28 on `main` to do anything. |
| Email: signup emails (Resend) | `services/email/emailService.js` `sendWelcomeEmail`, `sendNewUserAdminNotification` | merged | `email` #26 | Step 1 of 3. `@laneta/core/email`; sent from the Clerk webhook and `/user/me` when they create the user. New env: `RESEND_API_KEY`, `UNSUBSCRIBE_SECRET` (required, no fallback), `ADMIN_NOTIFY_EMAILS`. Testimonial deferred by the user (old content had invented testimonials); it will use Resend `scheduledAt`. Steps 2 (Resend webhook) and 3 (unsubscribe route): `ResendWebhook&unsubscribeRoute` #55. |
| Email queue (BullMQ) + queued emails | `emailQueue.js`, `emailWorker.js`; hot-game, odds-movement, reward-delivered, campaign emails | pr | `worker` #34 (merged in from `email-queue`, draft #56, on 2026-12-09) | Queue and consumer only. `@laneta/core/email-queue`: `enqueueEmail` / `enqueueEmailBulk` (shared Redis client; without `REDIS_URL` sends right away), `processEmailJob` (single or Resend batch, `EmailLog` written only while `queued`, `failed` only on the last attempt, 429 rate limit pauses the queue for Resend's `retry-after`, 1 s without one). Consumer in `apps/worker` (concurrency 2, `EMAIL_RATE_PER_SEC` jobs/s, default 5 of Resend's 10/s per team; laneta-server ran a fixed 4/s; `email-queue-rate`, PR #74). Rebuilt from closed PR #52. The queued emails themselves move with their features. No SMTP. |

## Other apps

| Functionality | Old repo | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Telegram bot | `laneta-server/telegram-bot` | todo | | `apps/telegram-bot`, Node. |
| Player app | `laneta-client-main` | todo | | `apps/client` |
| Landing pages | `laneta-lp-dev` | todo | | Route group inside `apps/client`. |
| Admin back office | `laneta-admin-main` | todo | | `apps/admin` |
