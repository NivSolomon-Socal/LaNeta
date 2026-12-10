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
| `packages/types`, `packages/markets`, `packages/ui`, `packages/config` | todo | | Create each one when a functionality first needs it. |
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
| Rewards (player): points, stations, referrals, social tasks | `GET /api/rewards/tasks`, `GET /my-points`, `GET /progress`, `GET /referral`, `POST /apply-referral`, `POST /feedback`, `POST /stations/:id/claim`, `POST /social-follow`, `GET/POST /upload-post`, `POST /telegram-join` | pr | `rewards-points-core` #32 (social tasks built on `rewards-social`, draft #58, merged into it 2026-12-09 for one review) | `@laneta/core/rewards` `awardPoints` is the only writer of earned points (per-user lock; task, dedup, max, cooldown, transaction, total and station unlocks in one DB transaction). Points `Decimal(12,2)`, numbers on the wire. Atomic station claim, 2 per hour per user; a reached station with no unlock row is unlocked on claim. `/my-points` sends no metadata or dedup key. Referral recorded once per new user (`User.referralAppliedAt`, new migration), even while the referral task is inactive; a code that differs from another user's real code saved in `referredBy` at signup is refused. Rewards seed (9 tasks, 5 stations) is create-only via `pnpm db:seed`. Deferred: `rewards:points_earned` socket, PostHog. Social tasks: follow claims and post submissions are saved as `pending` (points on admin approval, with admin rewards); `telegram_join` is inactive in the seed, so `telegram-join` answers 409 until it is turned on; parallel duplicate `social-follow` → 409 (was 500), `upload-post` check and insert under a per-user lock, non-string Telegram `username` → 400 (was 500), username at most 100 characters, each URL at most 2048. The Clerk webhook applies the signup referral code (`referredBy`) once, on `user.created` (also when `/me` created the row) and a `user.updated` that creates it; a database error there is a 500 so Svix retries (laneta-server lost the referral). The feedback award's description is "Submitted feedback", as in laneta-server. The `email_reply` task is turned off (migration `20261209130000_deactivate_email_reply_task`): it was earned through inbound email, which was dropped. |
| Watchlist | `routes/watchlist.js`: 4 routes, `GET/POST /`, `PATCH/DELETE /:eventId/:selectionName` | todo | | Works with the odds watchlist scheduler (worker). |
| Comments | `routes/comments.js`: 7 routes, mounted on `/api` | todo | | Includes reports and likes. |
| Sports / odds | `routes/sports.js`: 8 routes | pr | `sports` #10 (replaces closed #9) | Through the La Neta sports service with a vendor-agnostic provider layer. Redis cache follows #8. |
| Top events | `routes/topEvents.js`: 2 routes | pr | `sports` #10 | `GET /api/top-events` is ported. `POST /populate` stays on the sports service. Paired with `topEventsScheduler` (worker). |
| Unsubscribe | `routes/unsubscribe.js`: 1 route | merged | `ResendWebhook&unsubscribeRoute` #55 (was `unsubscribeRoute` #54) | Email step 3. `POST /api/unsubscribe`, `unsubscribeUser` in `@laneta/core/email`; same token as laneta-server, so old links keep working. Turns off `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions` (`oddsAlerts` stays on, as before: decided by the user). Changes: deleted user 404, missing preferences row created (both were 500). The client `/unsubscribe` page moves with `apps/client`. |

## Webhooks

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Resend | `POST /api/webhooks/resend` | merged | `ResendWebhook&unsubscribeRoute` #55 (was `resend-webhook` #27) | Email step 2. `@laneta/core/email-events`. Statuses only move forward; first open/click kept; hard bounce (`Permanent`) or complaint turns off all email preferences (laneta-server never caught hard bounces). Unexpected errors 500. New env: `RESEND_WEBHOOK_SECRET`. Redis dedup by `svix-id` (409 while a delivery is still being handled). Deferred: campaign counters + admin sockets (campaigns/worker); dropped: inbound `email.received` (support tickets removed), `contact.unsubscribed` (dead in old code). |
| QStash | `POST /api/webhooks/qstash` | deferred | `email` | Not migrating: QStash only delayed the testimonial email by 24h; Resend `scheduledAt` replaces it. |
| Tremendous | `POST /api/webhooks/tremendous` | pr | `tremendous` #62 | HMAC check on the raw body (constant time), event stored before answering (500 on a storage or handler error so Tremendous retries), statuses only move forward, the delivered email once. Changed: the old route answered 200 before storing. Not ported yet: the admin socket event (`apps/worker`, #34). New env: `TREMENDOUS_WEBHOOK_SECRET` (required). |
| Genius | `routes/geniusWebhooks.js`: 2 routes, `GET /api/webhooks/genius/signup`, `GET /fd` | pr | `rewards-points-core` #32 | Award `caliente_signup` / `caliente_fd` once to the `ACTIVE` user with the postback's click id; same 200 answers. Changed: `GENIUS_POSTBACK_SECRET` is required (laneta-server skipped the check when unset; now 500, nothing awarded) and compared in constant time; a deleted user doesn't match. |

## Admin API (`routes/admin*.js`, about 115 routes)

| Functionality | Old routes | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Admin core: users, stats, audit log, search | `GET /api/admin/users`, `GET/DELETE /users/:id`, `PATCH /users/:id/role`, `/ban`, `/preferences`, `GET /stats`, `/audit-log`, `/search` | pr | `admin-core` #33 | `@laneta/core/admin`. Active users only. Audit rows written in the change's transaction. Changed: delete = Clerk delete + soft delete (was hard delete); last superadmin can't be demoted; admins can be unbanned; referred users from `referredBy` (100 newest). Sensitive rate limit on role and delete, per admin, in its own `admin:<id>` bucket (not shared with `PATCH /me`). Deferred: engagement `segment` (filter ignored, detail null), `audit:action` socket, `onlineUsers` (0), trends data (snapshot job in the worker). `/stats/trends` dropped with `DailyStats` (user's decision, 2026-12-09). |
| Admin: rest of `routes/admin.js` | email logs/stats/suppress/test, engagement segments, watchlist stats/items, system health, online users + broadcast, comment moderation, banned words | pr | `admin-core` #33 | Ported on `admin-core` (user's decision, 2026-12-10: no separate branches). Engagement `segment` is live (list filter and detail). `/email/test` supports `welcome` and `admin_notification` only. Comment moderation and watchlist queries read the Prisma models directly; the banned-word cache is shared via `@laneta/core/comments-admin`. Realtime (online users, broadcast, `audit:action`) goes through a `RealtimeAdminGateway` with a no-op default until the worker registers one; system health reports scheduler and email queue as unknown. Reports and support tickets stay removed. |
| Admin rewards | `routes/adminRewards.js`: 25 routes | pr (14 merged in #32, 11 in #62) | `rewards-points-core` #32 (merged), `tremendous` #62 | 14 routes under `/api/admin/rewards`: tasks, stations (with stats), claims list, social-claims and post-submissions review (awards through the points writer, in one transaction with the status), bonus (`awardBonusPoints` under the points lock), stats, users. Audit entries through a no-op hook until admin-core #33 merges (then `recordAdminAction`). Changed: bad input 400, unknown ids 404, duplicate station points 409 (all were 500); two post reviews at once can't both succeed; bonus refused for deleted users. Not yet: claims `?format=csv` (#33), order display fields and the 11 payout routes (Tremendous), `rewards:post_submission_reviewed` socket (worker). `revokePoints` and `fulfillStation` aren't ported: nothing called them. |
| Campaigns | `routes/adminCampaigns.js`: 28 routes | pr | `admin-core` #33 | `@laneta/core/campaigns`: audience, step state machine, stats, all 28 routes. Delivery goes through a `CampaignDispatcher` (no-op default): send leaves recipients `queued` until the worker (#34) registers a real dispatcher, the scheduler cron fires scheduled steps, and the Resend webhook calls `recordRecipientResult`. Test sends go straight through Resend. Soft-deleted users excluded from audiences. |
| Segments | `routes/adminSegments.js`: 8 routes | pr | `admin-core` #33 | `@laneta/core/segments`. In laneta-server the engagement routes shadowed `GET /segments` and `GET /segments/:id`, so custom segments could not be read. Now `GET /segments` = engagement counts (what the admin app reads), `?type=custom` lists saved segments, `GET /segments/:id` = engagement list for `active`/`cooling`/`dead`, otherwise a saved segment. |
| Email templates | `routes/adminEmailTemplates.js`: 5 routes | pr | `admin-core` #33 | `@laneta/core/email-templates` (overrides with Redis cache, `renderTemplate`, rewards-program renderer). `rewards_program` is still rejected by the routes, as in laneta-server. |
| Custom reports | `routes/adminReportsCustom.js`: 7 routes | deferred | `db-changes` | Not migrating: `Report` table removed from the schema. |

## Background work → `apps/worker`

| Functionality | Old code | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Worker app scaffold (Socket.io + Redis adapter, node-cron, BullMQ) | `services/socketService.js`, `services/scheduler/*` | todo | | |
| Email: signup emails (Resend) | `services/email/emailService.js` `sendWelcomeEmail`, `sendNewUserAdminNotification` | merged | `email` #26 | Step 1 of 3. `@laneta/core/email`; sent from the Clerk webhook and `/user/me` when they create the user. New env: `RESEND_API_KEY`, `UNSUBSCRIBE_SECRET` (required, no fallback), `ADMIN_NOTIFY_EMAILS`. Testimonial deferred by the user (old content had invented testimonials); it will use Resend `scheduledAt`. Steps 2 (Resend webhook) and 3 (unsubscribe route): `ResendWebhook&unsubscribeRoute` #55. |
| Email queue (BullMQ) + queued emails | `emailQueue.js`, `emailWorker.js`; hot-game, odds-movement, reward-delivered, campaign emails | todo | | Needs Redis (#8) and `apps/worker`. No SMTP. |
| Schedulers | `campaignScheduler`, `digestScheduler`, `oddsWatchlistScheduler`, `topEventsScheduler`, `tremendousStuckOrderScheduler` | todo | | Port each one with the functionality it serves. Not ported: `dailyStatsSnapshot` (removed with `DailyStats` and `TelegramDailyStats` by the user, 2026-12-09; `remove-daily-stats`). `tremendousStuckOrderScheduler`: `runStuckOrderSweep` is in `@laneta/core/tremendous` (`tremendous` #62); the 30-minute cron job calling it comes after `apps/worker` (#34) merges. |

## Other apps

| Functionality | Old repo | Status | Branch / PR | Notes |
|---|---|---|---|---|
| Telegram bot | `laneta-server/telegram-bot` | todo | | `apps/telegram-bot`, Node. |
| Player app | `laneta-client-main` | todo | | `apps/client` |
| Landing pages | `laneta-lp-dev` | todo | | Route group inside `apps/client`. |
| Admin back office | `laneta-admin-main` | todo | | `apps/admin` |
