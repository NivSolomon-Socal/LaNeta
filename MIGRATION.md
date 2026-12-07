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
| Schema changes: remove admin reports, support tickets; points and price to decimals | pr | `db-changes` #18 | Drops 3 tables and 3 enums; `Campaign`, `CampaignStep` and `CampaignRecipient` stay. Points `Decimal(12,2)`, price `Decimal(10,2)`; `amountToBet` waits for #3/#7. `User.status` (`ACTIVE`/`DELETED`) for soft delete; the delete logic follows after #3. Foreign keys on `TremendousOrder` user/admin ids and `TelegramUser.userId`; `User.email` is `citext`, unique among `ACTIVE` users only (a deleted user keeps their email): every query by email must filter on `status`. |
| Claude workflow (skills, agent, tracker) | pr | `claude-workflow` #6 | |
| Build log (`/build-log` skill + `docs/build-log/`) | merged | `build-log` #14 | Follow-up #15 (open) updates the log after #13. |
| Redis (`@laneta/redis`, rate limits, Redis health) | pr | `redis` #8 | Per-IP limits on `/api/*`. Per-user limits (`withUserRateLimit`, `route-rate-limits` into `dev`): strict 2/hour on the station claim, sensitive 10/min on `PATCH /api/user/me` and admin role/delete. |
| Shared route wrappers: `withRole`, `withRateLimit`, `withApiKey`, `withErrors` | pr | `route-errors` (into `dev`) | `withAuth`, `withRole` and `withApiKey` are on `main` (`auth` #3); `withRateLimit` comes with `redis` #8 and `withUserRateLimit` (per signed-in user, inside `withAuth` / `withRole`) with `route-rate-limits`; `withErrors` is on `errors` (used by `/api/health`). `route-errors` puts `withErrors` inside `withAuth`, `withRole` and `withApiKey`: thrown errors (including a failed user lookup) answer the generic JSON 500, reported once with the user id; webhooks unchanged. |
| `packages/types`, `packages/markets`, `packages/ui`, `packages/config` | todo | | Create each one when a functionality first needs it. `packages/types` exists on `worker` with the socket contracts only. |
| Sentry error reporting | pr | `errors` #30 | Replaces the old SMTP error emails and PostHog `captureException`. `@sentry/nextjs` in `apps/api`, off without `SENTRY_DSN`; every `console.error` is reported, plus uncaught route errors; no bodies, query strings, cookies or secret headers, user by id only. `withErrors` (generic 500), `@laneta/core/errors`, JSON 404 for unknown `/api/*`. Not ported: request ids; the deliverability and top-events scheduler alert emails move with the worker. Ops: Sentry project, `SENTRY_DSN` on the `api` service, alert rules. |

## Player API (`laneta-server/routes`)

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Auth + Clerk webhook | `GET /api/user/me`, `POST /api/webhooks/clerk` | pr | `auth` #3 | Targets `main` (retargeted 2026-12-02 after `db` merged). |
| User soft delete | `POST /api/webhooks/clerk` `user.deleted` | pr | `user-soft-delete` #21 | The row is kept as `DELETED` with name, email, phone number, time zone and other details; their comments are kept as `removed` (other users' replies under them stay); everything else the user owns in other tables is deleted; onboarding is reset. Tremendous orders, audit logs, campaigns and segments are kept. |
| Clerk webhook event order | `POST /api/webhooks/clerk` `user.updated` | pr | `clerk-webhook-order` #24 | `user.updated` syncs the user Clerk has now, not the event payload, so a late or retried delivery can't write older data. Gone from Clerk → 200, no change; A brief Clerk 429 or 5xx is retried (3 tries, ~1.2s); still unreachable → 500 and Svix retries. One Clerk API call per event (more on retry); no schema change. |
| Onboarding | `POST /api/user/onboarding` | pr | `onboarding` #20 (replaces #5, which was merged by mistake and undone on 2026-12-03) | Phone number is now required: `apps/client` must send `phoneNumber`. `amountToBet` is optional and defaults to 100 (also the database default and the `/me` fallback; was 0). A deleted user who signs up again with the same email starts onboarding over. The PostHog event is deferred. |
| User profile | `PATCH /api/user/me`, `PATCH /api/user/tracking`, `POST /api/user/alerts/toggle`, `GET /api/user/subscription` | pr | `user-profile` #7 (base must be retargeted from `onboarding` to `main`) | Up to date with `main`, which now contains `onboarding`. A preferences row created here starts with `promotions` off (no recorded consent). `PATCH /me` accepts `phoneCountry` like onboarding. As in laneta-server, `timeZone` must be a string of 1–64 characters and `emailPreferences` ignores null, non-objects and unknown keys; an unknown time zone is dropped instead of stored. |
| Affiliate click fallback | `middleware/clerkAuth.js` → `services/affiliate/clickFallback.js` (`ensureUserTracking`) | deferred | | Decided 2026-12-03 to leave it out of `user-profile`. On any authenticated request from a user older than 30s with no `clickId` and no `network`, laneta-server fetched a billable organic click from `ORGANIC_URL` and saved it (per-process dedupe, PostHog event). Port it fire-and-forget (likely a worker job rather than inside `withAuth`), with a Redis-backed dedupe instead of the in-memory set. |
| Rewards (player): points, stations, referrals | `GET /api/rewards/tasks`, `GET /my-points`, `GET /progress`, `GET /referral`, `POST /apply-referral`, `POST /feedback`, `POST /stations/:id/claim` | pr | `rewards-points-core` #32 | `@laneta/core/rewards` `awardPoints` is the only writer of earned points (per-user lock; task, dedup, max, cooldown, transaction, total and station unlocks in one DB transaction). Points `Decimal(12,2)`, numbers on the wire. Atomic station claim. Referral recorded once per new user (`User.referralAppliedAt`, new migration), even while the referral task is inactive. Rewards seed (9 tasks, 5 stations) is create-only via `pnpm db:seed`. Claim rate limit (2/hour per user) added in `route-rate-limits`. The Clerk webhook and the `/me` fallback apply the sign-up referral code (`signup-referral`). Deferred: `rewards:points_earned` socket, PostHog. |
| Rewards (player): social tasks | `POST /api/rewards/social-follow`, `GET/POST /upload-post`, `POST /telegram-join` | todo | | Needs `rewards-points-core` on `main` (uses `awardPoints`). |
| Watchlist | `routes/watchlist.js`: 4 routes, `GET/POST /`, `PATCH/DELETE /:eventId/:selectionName` | branch | `watchlist` | Ported: `GET/POST /api/watchlist`, `PATCH/DELETE /api/watchlist/:eventId/:selectionName`, `@laneta/core/watchlist`. Fixed: the 10-item limit only stops new selections and holds under concurrent adds; adding again also updates `eventName` and `startTime`; selection names decoded once. Deferred: PostHog events, the odds watchlist scheduler (worker) and the admin counts. |
| Comments | `routes/comments.js`: 7 routes, mounted on `/api` | todo | | Includes reports and likes. |
| Sports / odds | `routes/sports.js`: 8 routes | pr | `sports` #10 (replaces closed #9) | Through the La Neta sports service with a vendor-agnostic provider layer. Redis cache done on `sports-cache` (into `dev`): 180 s per vendor and parameters, like laneta-server; errors and empty sport answers not cached. |
| Top events | `routes/topEvents.js`: 2 routes | pr | `sports` #10 | `GET /api/top-events` is ported, its answer cached 900 s per vendor and options (`sports-cache`; laneta-server's response cache). `POST /populate` stays on the sports service; no cache invalidation route yet. Paired with `topEventsScheduler` (worker). |
| Unsubscribe | `routes/unsubscribe.js`: 1 route | todo | | Email preferences. |

## Webhooks

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Resend | `POST /api/webhooks/resend` | pr | `resend-webhook` #27 | Email step 2. `@laneta/core/email-events`. Statuses only move forward; first open/click kept; hard bounce (`Permanent`) or complaint turns off all email preferences (laneta-server never caught hard bounces). Unexpected errors 500. New env: `RESEND_WEBHOOK_SECRET`. Deferred: Redis dedup (#8), campaign counters + admin sockets (campaigns/worker); dropped: inbound `email.received` (support tickets removed), `contact.unsubscribed` (dead in old code). |
| QStash | `POST /api/webhooks/qstash` | deferred | `email` | Not migrating: QStash only delayed the testimonial email by 24h; Resend `scheduledAt` replaces it. |
| Tremendous | `POST /api/webhooks/tremendous` | todo | | Moves with rewards payouts. |
| Genius | `routes/geniusWebhooks.js`: 2 routes | todo | | |

## Admin API (`routes/admin*.js`, about 115 routes)

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Admin core: users, stats, audit log, search | `GET /api/admin/users`, `GET/DELETE /users/:id`, `PATCH /users/:id/role`, `/ban`, `/preferences`, `GET /stats`, `/stats/trends`, `/audit-log`, `/search` | pr | `admin-core` #33 | `@laneta/core/admin`. Active users only. Audit rows written in the change's transaction. Changed: delete = Clerk delete + soft delete (was hard delete); last superadmin can't be demoted; admins can be unbanned; referred users from `referredBy`. Deferred: engagement `segment` (filter ignored, detail null), `audit:action` socket, `onlineUsers` (0), trends data (snapshot job in the worker). Role and delete rate limits (10/min per admin) added in `route-rate-limits`. |
| Admin: rest of `routes/admin.js` | email logs/stats/suppress/test, watchlist stats, hot games, notifications, system health, comment moderation | todo | | Comment moderation moves with comments; email routes with email; hot games with sports; notifications and system health with the worker. Skip reports and support tickets (removed in `db-changes`). |
| Admin rewards | `routes/adminRewards.js`: 25 routes | todo | | Bonus and revoke go through the same single points writer as player rewards. |
| Campaigns | `routes/adminCampaigns.js`: 28 routes | todo | | Depends on email and segments. `Campaign`, `CampaignStep` and `CampaignRecipient` stay in the schema. |
| Segments | `routes/adminSegments.js`: 8 routes | todo | | |
| Email templates | `routes/adminEmailTemplates.js`: 5 routes | todo | | |
| Custom reports | `routes/adminReportsCustom.js`: 7 routes | deferred | `db-changes` | Not migrating: `Report` table removed from the schema. |

## Background work → `apps/worker`

| Functionality | Old code | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Worker app scaffold: Socket.io + Redis adapter | `services/socketService.js` | branch | `worker` | `apps/worker`, `@laneta/core/realtime` (publish + presence), `@laneta/types` (socket events). Clerk-verified connections. Tested end to end against a real Redis. Not yet: deploy config, callers (each moves with its own functionality), `onlineUsers` in admin stats. |
| Worker: node-cron schedulers, BullMQ consumers | `services/scheduler/*` | todo | | Port each with the functionality it serves. |
| Email: signup emails (Resend) | `services/email/emailService.js` `sendWelcomeEmail`, `sendNewUserAdminNotification` | pr | `email` #26 | Step 1 of 3. `@laneta/core/email`; sent from the Clerk webhook and `/user/me` when they create the user. New env: `RESEND_API_KEY`, `UNSUBSCRIBE_SECRET` (required, no fallback), `ADMIN_NOTIFY_EMAILS`. Testimonial deferred by the user (old content had invented testimonials); it will use Resend `scheduledAt`. Next: Resend webhook (step 2), unsubscribe route (step 3). |
| Email queue (BullMQ) + queued emails | `emailQueue.js`, `emailWorker.js`; hot-game, odds-movement, reward-delivered, campaign emails | pr | `email-queue` (into `dev`) | The queue only: producer in `@laneta/core/email-queue` (`enqueueEmail`, `enqueueEmailBulk`, old defaults; without `REDIS_URL` it sends right away, with Redis down enqueue throws), consumer in `apps/worker` (concurrency 2, 4 jobs/s, batch with fallback to single sends, EmailLog sent/failed). Welcome and team notification stay direct. Queued emails still to port, each with its feature: hot-game alert burst (batch, top events), odds-movement alert (watchlist scheduler), reward-delivered (rewards payouts), campaign emails (campaigns; counters hook left as a TODO). Admin system-health queue counts come with the admin system routes. No SMTP. |
| Schedulers | `campaignScheduler`, `dailyStatsSnapshot`, `digestScheduler`, `oddsWatchlistScheduler`, `topEventsScheduler`, `tremendousStuckOrderScheduler` | todo | | Port each one with the functionality it serves. |

## Other apps

| Functionality | Old repo | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Telegram bot | `laneta-server/telegram-bot` | todo | | `apps/telegram-bot`, Node. |
| Player app | `laneta-client-main` | todo | | `apps/client` |
| Landing pages | `laneta-lp-dev` | todo | | Route group inside `apps/client`. |
| Admin back office | `laneta-admin-main` | todo | | `apps/admin` |
