# Build log

How La Neta's monorepo was built, one step at a time. Each step has its own file with its design (what it had to do and why), a changelog of every change made to it, and its implementation (what was built and how it was verified). Written by the `build-log` skill (`.claude/skills/build-log/`). Files written before 2026-12-06 use earlier layouts and have no Changelog section.

Status: ✅ merged · 🟡 PR open · 🔵 branch only · ⛔ closed, not merged · ↩️ reverted or removed from `main` · 🗑️ merged, later removed

**Last updated** is the date of the step's latest commit, merge or close.

| # | Date | Step | Status | PR | Last updated | Summary |
|---|---|---|---|---|---|---|
| 1 | 2026-12-01 | [Monorepo scaffold](2026-12-01-nextjs-server.md) | ✅ merged | #1 | 2026-12-01 | pnpm + Turborepo, `apps/api` (Next.js 16) with `/api/health`, CLAUDE.md working rules |
| 2 | 2026-12-01 | [Postgres + Prisma](2026-12-01-db.md) | ✅ merged | #2 | 2026-12-02 | `@laneta/db`: Prisma 7, old schema + migrations unchanged, DB health check |
| 3 | 2026-12-01 | [Auth (Clerk)](2026-12-01-auth.md) | ✅ merged | #3 | 2026-12-03 | `withAuth`/`withRole`/`withApiKey`, Clerk webhook, `GET /api/user/me`, `@laneta/core/users` |
| 4 | 2026-12-01 | [Auth load test](2026-12-01-auth-load-test.md) | ⛔ closed | #4 | 2026-12-01 | k6 baseline for `/me` and the webhook; the approach continued in onboarding |
| 5 | 2026-12-01 | [Onboarding](2026-12-01-onboarding.md) | ✅ merged | #20 (#5 merged 2026-12-03, then removed from `main` by a force-push) | 2026-12-06 | `POST /api/user/onboarding`, required E.164 phone number, atomic completion |
| 6 | 2026-12-01 | [Claude workflow](2026-12-01-claude-workflow.md) | ✅ merged | #6 | 2026-12-02 | `/migrate`, `/next`, `/verify`, `/pr-check` skills, legacy-mapper agent, `MIGRATION.md` |
| 7 | 2026-12-01 | [User profile](2026-12-01-user-profile.md) | ✅ merged | #7 | 2026-12-08 | Profile/tracking/alerts/subscription routes; preferences created without promotional consent; `PATCH /me` limited to 10 a minute per user; Clerk name update retried within 5s, before the database transaction opens |
| 8 | 2026-12-02 | [Redis](2026-12-02-redis.md) | ✅ merged | #8 | 2026-12-07 | `@laneta/redis`, rate limits on `/api/*`, Redis in health, fail-open |
| 9 | 2026-12-02 | [Sports](2026-12-02-sports.md) | 🟡 PR open | #10 (replaces closed #9) | 2026-12-10 | `/api/sports/*` + `/api/top-events` via a vendor-agnostic provider layer, Redis cache with laneta-server's rules; includes the top-events step (#66) |
| 10 | 2026-12-02 | [Merge flow](2026-12-02-merge-flow.md) | 🗑️ removed | #11, #12; removed in #13 | 2026-12-02 | `pnpm merge-flow` → live `MERGE-FLOW.md` with the PR merge order and history; removed the same day as not relevant |
| 11 | 2026-12-02 | [Build log](2026-12-02-build-log.md) | ✅ merged | #14, #15 | 2026-12-02 | This log and the `build-log` skill |
| 12 | 2026-12-02 | [Approval rules](2026-12-02-approval-rules.md) | ✅ merged | #16 | 2026-12-02 | Open PRs and merge (incl. `git merge` between branches) only after explicit approval; enforced with `ask` rules |
| 13 | 2026-12-02 | [Build log format](2026-12-02-build-log-format.md) | ✅ merged | #17 | 2026-12-02 | Design-doc layout for new step files: why, goals / non-goals / anti-goals, approaches, design, ops, calls made by Claude |
| 14 | 2026-12-03 | [DB changes](2026-12-03-db-changes.md) | ✅ merged | #18 | 2026-12-03 | Removes admin reports, support tickets (campaigns stay); user status (`DELETED`); exact decimals for points and price; real user foreign keys; case-insensitive unique email |
| 15 | 2026-12-06 | [User soft delete](2026-12-06-user-soft-delete.md) | ✅ merged | #21 | 2026-12-06 | `user.deleted` keeps the row as `DELETED` with its details, deletes everything the user owns, resets onboarding |
| 16 | 2026-12-06 | [Build log changelog](2026-12-06-build-log-changelog.md) | ✅ merged | #22 | 2026-12-06 | Step files track every change (Changelog, last logged commit, full commit list); `/build-log sync`; this timeline; the hook flags unlogged commits |
| 17 | 2026-12-06 | [Build log trigger](2026-12-06-build-log-trigger.md) | ✅ merged | #23 | 2026-12-06 | A Stop hook makes Claude create or update a feature's build log before ending its turn |
| 18 | 2026-12-06 | [Architecture docs](2026-12-06-architecture-docs.md) | ✅ merged | #25 | 2026-12-06 | Target and current architecture in `docs/architecture/`; `/architecture` skill and a Stop hook keep the current doc updated after each feature |
| 19 | 2026-12-06 | [Clerk webhook order](2026-12-06-clerk-webhook-order.md) | ✅ merged | #24 | 2026-12-08 | `user.created` and `user.updated` use Clerk's current user, so late or retried events can't overwrite newer data, and a `user.updated` before a failed `user.created` creates the row (and sends the signup emails); brief Clerk errors (429 with Retry-After, 5xx, network) retried in every Clerk call |
| 20 | 2026-12-07 | [Remove load tests](2026-12-07-remove-load-tests.md) | ✅ merged | #31 (load-test fix #29 closed) | 2026-12-07 | Removes the k6 load tests; a flexible load test covering many services comes before deployment |
| 21 | 2026-12-07 | [Email](2026-12-07-email.md) | ✅ merged | #26 | 2026-12-08 | Welcome email and new-signup notification through Resend (`@laneta/core/email`), 3s response limit and welcome retries; QStash dropped, testimonial deferred |
| 22 | 2026-12-07 | [Resend webhook](2026-12-07-ResendWebhook&unsubscribeRoute.md) | ✅ merged | #55 (was #27, closed by the branch rename) | 2026-12-08 | `POST /api/webhooks/resend`: delivery events update `EmailLog` (statuses only forward, first open/click); hard bounces and complaints turn off email; Redis dedup by `svix-id` |
| 23 | 2026-12-07 | [Watchlist](2026-12-07-watchlist.md) | 🟡 PR open | #28 | 2026-12-08 | `GET`/`POST /api/watchlist`, `PATCH`/`DELETE /api/watchlist/:eventId/:selectionName`; step file on the `watchlist` branch |
| 24 | 2026-12-07 | [Errors](2026-12-07-errors.md) | 🟡 PR open | #30 | 2026-12-08 | Sentry error reporting, `withErrors`, JSON 404 for unknown `/api` paths; step file on the `errors` branch |
| 25 | 2026-12-07 | [Rewards points core](2026-12-07-rewards-points-core.md) | 🟡 PR open | #32 | 2026-12-08 | Single points writer, stations, referrals, 7 `/api/rewards` routes; step file on the `rewards-points-core` branch |
| 26 | 2026-12-07 | [Admin core](2026-12-07-admin-core.md) | 🟡 PR open | #68 (was #33, reverted) | 2026-12-15 | 37 `/api/admin` endpoints (users, stats, audit log, search, email, email templates, engagement segments, comment moderation and banned words, watchlist, notifications, system health, hot games), `@laneta/core/{admin,admin-ops,comments-admin,email-templates}`, audit rows in the change's transaction, realtime (online users, broadcast, `audit:action`); trends removed with `DailyStats`; campaigns and saved segments moved to `campaign` #71 |
| 27 | 2026-12-07 | [Worker](2026-12-07-worker.md) | 🟡 PR open | #34 | 2026-12-09 | `apps/worker`: Socket.io server, realtime publisher, socket event types, cron and queue runners, BullMQ email queue (from `email-queue`), hot-game alerts and the odds watchlist job (from `odds-jobs`); step file on the `worker` branch |
| 28 | 2026-12-08 | [Workflow: stacked branches](2026-12-08-workflow-stacking.md) | ✅ merged | #53 | 2026-12-08 | A branch may be stacked on another open PR's branch when it needs its code and the user approves; PR into `main` after the base merges (merge commit) |
| 29 | 2026-12-08 | [Unsubscribe route](2026-12-08-unsubscribeRoute.md) | ✅ merged | #55, with the Resend webhook (was #54, closed) | 2026-12-08 | Email step 3: `POST /api/unsubscribe` with laneta-server's signed links; deleted users 404, missing preferences row created; merged into `ResendWebhook&unsubscribeRoute` |
| 30 | 2026-12-08 | [Email queue](2026-12-08-email-queue.md) | ✅ merged into `worker` | #56 → `worker` (now part of #34) | 2026-12-09 | BullMQ `email` queue in `@laneta/core`, consumer in `apps/worker`; step file on the `email-queue` branch |
| 28 | 2026-12-09 | [Remove daily stats](2026-12-09-remove-daily-stats.md) | ✅ merged | #60 | 2026-12-09 | Drops `DailyStats` and `TelegramDailyStats` (migration `20261209120000_remove_daily_stats`); merged 2026-12-09 (the database being shared with laneta-server was the open question) |
| 31 | 2026-12-08 | [Comments](2026-12-08-comments.md) | 🟡 PR open | #57 | 2026-12-09 | 7 comment routes (list, get, post, delete, like, report, replies), 422-entry banned-word list matched as whole words or prefixes (accents, look-alikes, spaced letters handled), comment bans, 10 comments an hour per user, keyset pages; points, realtime and AI moderation follow |
| 32 | 2026-12-08 | [Tracker sync](2026-12-08-tracker-sync.md) | 🟡 PR open | #59 | 2026-12-08 | `MIGRATION.md` and this log brought up to date with `main`: 11 tracker rows and 12 steps marked merged, timeline extended to #7 |
| 33 | 2026-12-09 | [Onboarding Postman collection](2026-12-09-onboarding-postman.md) | 🔵 branch only | none | 2026-12-09 | Onboarding Newman collection in the repo, generated; new Clerk user per reset (soft delete); expectations match `main` (default amount, ignored time zones) |
| 34 | 2026-12-10 | [Top events](2026-12-10-top-events.md) | 🟡 merged into `sports` | #66 → `sports` (reaches `main` with #10) | 2026-12-10 | `POST /api/top-events/populate`, odds-feed provider and the top-events pipeline (extraction, AI ranking, odds, accumulation, runner) in `@laneta/sports` |
| 35 | 2026-12-09 | [Hot-game alerts](2026-12-09-hot-game-alerts.md) | ✅ merged into `worker` | none of its own (part of #34) | 2026-12-09 | Worker cron (Mon/Thu 09:00) reads `/api/top-events`, emails the new hot games through the email queue; Redis set of alerted ids, first run records only |
| 36 | 2026-12-09 | [Odds jobs](2026-12-09-odds-jobs.md) | ✅ merged into `worker` | none of its own (part of #34) | 2026-12-09 | Worker cron job `odds-watchlist` (every 30 min) alerting users when a watched price moves by 0.15 or more or reaches their target (live event for online users, one email for offline users), `@laneta/core/odds-watchlist`, `sendOddsMovementEmail`; laneta-server's odds email never worked |
| 37 | 2026-12-15 | [Player app (`apps/client`)](2026-12-15-client.md) | 🟡 PR open | #75 | 2026-12-15 | `laneta-client-main` as `apps/client`, upgraded to Next 16 / React 19 / Clerk 7 (the Core 2 SDK can no longer sign in); optional `NEXT_PUBLIC_SOCKET_URL`; the worker loads its `.env.local`; full stack runs locally with `pnpm dev` (`docs/local-dev.md`) |
| 38 | 2026-12-16 | [Onboarding fixes](2026-12-16-onboarding-fixes.md) | ✅ merged into `client` | #76 → `client` | 2026-12-17 | Required onboarding fields enforced: `/me` `missingFields`, 403 "Onboarding incomplete" from `withAuth`, `/onboarding?step=` URL steps with phone as its own step, single-step mode for one missing field, prefilled restart for several, client fails closed |
| 39 | 2026-12-16 | [Realtime fixes](2026-12-16-realtime-fixes.md) | ✅ merged into `client` | #77 → `client` | 2026-12-17 | Client: notifications stored per user and hidden on sign-out or user change; socket sends a fresh token on every connection attempt, reconnects included, and retries connections the worker refused |
| 40 | 2026-12-17 | [Remove Clarity](2026-12-17-remove-clarity.md) | 🟡 PR open | #87 | 2026-12-17 | Inline Microsoft Clarity script removed from the player app's root layout (stacked on `client`); the copy loaded through GTM must be removed in the GTM dashboard |
| 41 | 2026-12-16 | [Rewards fixes](2026-12-16-rewards-fixes.md) | 🟡 PR open | #78 | 2026-12-17 | One attribution system (`src/lib/attribution.ts`): the proxy saves `ref` (30 days) and `var1`/`var2`/`area` (1 year, first click wins) as cookies, also from Clerk's `redirect_url`; server routes send them to the API; a referral applies only to Clerk accounts created after it, checked in the client's route, one request at a time; feedback form keeps text on failure; a missing API is "unavailable" (the proxy keeps the API's 404), a temporary failure an error on `/rewards`; unlabelled Caliente missions hidden |

## Timeline

Every merge, close, revert and direct change on `main`, oldest first (times in UTC). Rebuilt by `/build-log sync`; last synced 2026-12-08. PRs into the deleted `dev` branch (#35–#52) and #56 (into `worker`) are not events on `main` and are not listed.

| Date | Event | PR | Step | What changed |
|---|---|---|---|---|
| 2026-12-01 | 🌱 first commit | none | none | `1aad841`, the repo's first commit (before the monorepo) |
| 2026-12-01 | ✅ merged | #1 | [Monorepo scaffold](2026-12-01-nextjs-server.md) | pnpm + Turborepo, `apps/api` with `/api/health` |
| 2026-12-01 | ⛔ closed | #4 | [Auth load test](2026-12-01-auth-load-test.md) | k6 load test closed unmerged; the approach continued in onboarding |
| 2026-12-02 | ✅ merged | #2 | [Postgres + Prisma](2026-12-01-db.md) | `@laneta/db` with Prisma 7 and the old schema |
| 2026-12-02 | ⛔ closed | #9 | [Sports](2026-12-02-sports.md) | First sports PR closed unmerged; replaced by #10 with a provider layer |
| 2026-12-02 13:03 | ✅ merged | #11 | [Merge flow](2026-12-02-merge-flow.md) | Live `MERGE-FLOW.md` with the PR merge order |
| 2026-12-02 13:10 | ✅ merged | #12 | [Merge flow](2026-12-02-merge-flow.md) | History of merged and closed PRs in `MERGE-FLOW.md` |
| 2026-12-02 13:23 | ✅ merged | #14 | [Build log](2026-12-02-build-log.md) | `build-log` skill and the retroactive log |
| 2026-12-02 13:28 | 🗑️ removed | #13 | [Merge flow](2026-12-02-merge-flow.md) | Merge-flow script, hooks and pnpm command removed |
| 2026-12-02 14:32 | ✅ merged | #16 | [Approval rules](2026-12-02-approval-rules.md) | PRs and merges only after explicit approval |
| 2026-12-02 14:35 | ✅ merged | #15 | [Build log](2026-12-02-build-log.md) | Log brought up to date: merge flow removed in #13, build log merged in #14 |
| 2026-12-02 14:36 | ✅ merged | #6 | [Claude workflow](2026-12-01-claude-workflow.md) | Migration skills, legacy-mapper agent, `MIGRATION.md` |
| 2026-12-02 17:36 | ✅ merged | #17 | [Build log format](2026-12-02-build-log-format.md) | Design-doc layout for new step files |
| 2026-12-03 13:14 | ✅ merged | #18 | [DB changes](2026-12-03-db-changes.md) | Schema cleanup, user status, exact decimals, user foreign keys, case-insensitive email |
| 2026-12-03 15:59 | ✅ merged | #3 | [Auth (Clerk)](2026-12-01-auth.md) | Clerk auth wrappers, webhook, `GET /api/user/me` |
| 2026-12-03 16:02 | ✅ merged | #5 | [Onboarding](2026-12-01-onboarding.md) | `POST /api/user/onboarding` merged (merge commit `2cf1b46`) |
| 2026-12-03 16:08 | ⛔ closed | #19 | [Onboarding](2026-12-01-onboarding.md) | PR to revert #5 closed unmerged |
| 2026-12-03 16:12 | ↩️ force-push | none | [Onboarding](2026-12-01-onboarding.md) | `main` reset from `2cf1b46` to `33d2985` (#3's merge), removing #5 from `main`'s history; onboarding reopened as #20 |
| 2026-12-06 13:17 | ✅ merged | #21 | [User soft delete](2026-12-06-user-soft-delete.md) | `user.deleted` keeps the row as `DELETED`, deletes what the user owns, resets onboarding |
| 2026-12-06 14:00 | ✅ merged | #22 | [Build log changelog](2026-12-06-build-log-changelog.md) | Step files track every change; `/build-log sync`; this timeline |
| 2026-12-06 14:22 | ✅ merged | #23 | [Build log trigger](2026-12-06-build-log-trigger.md) | Stop hook creates or updates a feature's build log |
| 2026-12-06 15:21 | ✅ merged | #20 | [Onboarding](2026-12-01-onboarding.md) | `POST /api/user/onboarding` with a required phone number (replaces #5) |
| 2026-12-06 17:39 | ✅ merged | #25 | [Architecture docs](2026-12-06-architecture-docs.md) | Target and current architecture in `docs/architecture/`, `/architecture` skill |
| 2026-12-07 12:40 | ⛔ closed | #29 | [Remove load tests](2026-12-07-remove-load-tests.md) | k6 load-test fix closed unmerged; the load tests were removed instead |
| 2026-12-07 13:06 | ✅ merged | #31 | [Remove load tests](2026-12-07-remove-load-tests.md) | k6 load tests removed |
| 2026-12-07 16:59 | ✅ merged | #8 | [Redis](2026-12-02-redis.md) | `@laneta/redis`, rate limits on `/api/*`, Redis in health |
| 2026-12-08 09:51 | ✅ merged | #53 | [Workflow: stacked branches](2026-12-08-workflow-stacking.md) | A branch may be stacked on an open PR's branch when needed and approved |
| 2026-12-08 09:54 | ✅ merged | #26 | [Email](2026-12-07-email.md) | Welcome and new-signup emails through Resend |
| 2026-12-08 10:20 | ⛔ closed | #54 | [Unsubscribe route](2026-12-08-unsubscribeRoute.md) | Closed unmerged; the route ships with the Resend webhook in #55 |
| 2026-12-08 10:21 | ⛔ closed | #27 | [Resend webhook](2026-12-07-ResendWebhook&unsubscribeRoute.md) | Closed by the branch rename; continued as #55 |
| 2026-12-08 12:23 | ✅ merged | #24 | [Clerk webhook order](2026-12-06-clerk-webhook-order.md) | Clerk webhooks use Clerk's current user; Clerk calls retried |
| 2026-12-08 12:50 | ✅ merged | #55 | [Resend webhook](2026-12-07-ResendWebhook&unsubscribeRoute.md), [Unsubscribe route](2026-12-08-unsubscribeRoute.md) | `POST /api/webhooks/resend` and `POST /api/unsubscribe` |
| 2026-12-08 14:08 | ✅ merged | #7 | [User profile](2026-12-01-user-profile.md) | Profile, tracking, alerts and subscription routes |
