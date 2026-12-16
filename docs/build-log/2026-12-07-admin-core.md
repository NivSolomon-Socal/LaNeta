# Admin core: users, stats, audit log and search

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `admin` (was `admin-core`) |
| **PR** | [#68](https://github.com/NivSolomon-Socal/LaNeta/pull/68) → `main` (draft; was #33, reverted in #67) |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-15 |
| **Last logged commit** | `6c51de6` admin: architecture and tracker - worker job status, manual hot-game runs, dead users out of hot-game alerts (the suppression commits `4245f48`, `19d9bea`, `ef0e36a`, `247b781` still need their entry) |
| **Tests** | db 2, redis 40, sports 269, worker 143, core 711, api 515, all passing with `TEST_REDIS_URL` set; type-check and build of every workspace ✅ (2026-12-15) |
| **Depends on** | auth (`withRole`, `withApiKey`, `clerkClient`), user soft delete (`deleteUserByClerkId`), db (`AuditLog`), all on `main`. Independent of every open PR |

## Why
The admin back office still talks to laneta-server for everything. User management, the dashboard stats and the audit log are its core and need nothing that isn't on `main`. The old code also hard-deleted users (the new API soft-deletes everywhere) and wrote audit rows after the fact, fire-and-forget.

## What we verified (2026-12-07)
Old code (legacy map plus reading `routes/admin.js`, `utils/adminFilters.js`, `services/auditLog.js`, `middleware/internalApiKey.js`) and the admin app (`laneta-admin-main`):
- Router guard: internal API key, or a signed-in `admin`/`superadmin`; role and delete are superadmin only. The API key acts as a superadmin with no user id, so its audit rows have `adminId` null.
- Responses are plain objects (`{ success: true }` only for ban and delete) and errors `{ error }`; the admin app reads them directly.
- The users list filters, sort and paging (limit 1–100, invalid values dropped), and `?format=csv` exports only the current page.
- Delete: Clerk `users.deleteUser` (404 ignored, other errors 502), then a **hard** `user.delete`.
- Ban: banning admins is refused, and so is unbanning them, so a banned admin stays banned.
- Role: only your own demotion is refused; nothing protects the last superadmin.
- The admin audit-log page reads `log.admin.firstName` without a null check, so rows without an admin (API key, deleted admin) break it.
- `referredUsers` in the detail comes from referral point transactions, empty while the referral task is inactive.
- The engagement segment (list filter and detail) is computed from `EmailLog` by the email services, not ported.
- Role and delete had `sensitiveRateLimit` (10 a minute per IP).

## Goals
1. The same 10 routes, responses and error strings, for active users only.
2. Every admin change and its audit row commit together.
3. Deleting a user from the admin leaves the same state as Clerk's `user.deleted` (soft delete).
4. No way to lock the platform out of superadmins.

## Non-goals
- The rest of `routes/admin.js`: email logs/stats/suppress/test (with email), watchlist stats, hot games (with sports), notifications and system health (worker), comment moderation (with comments). Reports and support tickets are gone for good.
- Admin rewards, campaigns, segments, email templates.
- The engagement `segment`, the `audit:action` socket event, `onlineUsers`.
- `GET /stats/trends` and the daily stats snapshot: removed from the new system with `DailyStats` (user's decision, 2026-12-09).

## Anti-goals
- A deleted user showing up in a list, search, stats or detail. Tested.
- An admin change without its audit row, or an audit row for a change that didn't happen. Tested (same transaction; refused changes write nothing).
- The last superadmin demoted, including by two superadmins demoting each other at once (serialized with an advisory lock).
- A Clerk failure leaving the user soft-deleted here but alive in Clerk. Tested (502, nothing deleted).

## Design
### API (`apps/api/app/api/admin/`)
All routes use `withRole([...], handler, { allowApiKey: true })`; role and delete use `["superadmin"]`.

| Route | Success | Errors |
|---|---|---|
| `GET /users` | `{ total, page, limit, totalPages, users }` or CSV (`users-YYYY-MM-DD.csv`) | 500 `Failed to list users` |
| `GET /users/:id` | user + `segment: null`, `referredByUser`, `referredUsers` | 404 `User not found`, 500 `Failed to get user detail` |
| `PATCH /users/:id/role` | `{ id, email, role }` | 400 `Invalid role. Must be: user, admin, superadmin`, 400 `Cannot change your own role`, 400 `Cannot demote the last superadmin` (new), 404, 500 `Failed to update role` |
| `PATCH /users/:id/ban` | `{ success: true }` | 400 `isBanned must be a boolean`, 400 `Cannot ban yourself`, 400 `Cannot ban admin users`, 404, 500 `Failed to update ban status` |
| `PATCH /users/:id/preferences` | `{ alerts, sportsAlerts, weeklyDigest, promotions }` | 400 `No valid preference fields provided`, 404, 500 `Failed to update preferences` |
| `DELETE /users/:id` | `{ success: true }` | 400 `Cannot delete yourself`, 400 `Cannot delete admin users`, 404, 502 `Failed to delete user from auth provider`, 500 `Failed to delete user` |
| `GET /stats` | the 9 old keys, `onlineUsers: 0` | 500 `Failed to get stats` |
| `GET /audit-log` | `{ total, page, limit, totalPages, logs }` or CSV | 500 `Failed to get audit log` |
| `GET /search` | `{ users }` (2+ characters, top 5) | 500 `Failed to search` |

Error bodies come from `jsonError`, so they also carry `success: false`.

### Core (`@laneta/core/admin`)
- `filters.ts`: `parseList`, `parseBool`, `parseDateRange`, `parseSort`, `parseAdminPaging`, `wantsCsv` (laneta-server's rules). `csv.ts`: `toCsv`, `csvFilename`.
- `users.ts`: every query filters `status: "ACTIVE"`. Role, ban and preferences run in one transaction with `recordAdminAction`. Role changes take `pg_advisory_xact_lock('admin:roles')` and refuse to demote the last active superadmin (`canDemoteSuperadmin`). Delete: `checkUserDelete`, the route deletes the Clerk account, then `softDeleteUser` (`deleteUserByClerkId`, then the audit row; a webhook that got there first is fine).
- `audit.ts`: `recordAdminAction(db | tx, actor, { action, targetId, targetType, details })`; `listAuditLog` with filters, an `{ email: "internal", firstName: "Internal" }` stand-in for rows without an admin, and CSV.
- `stats.ts`: `getAdminStats` (active users; filtered relation counts per subscription).
- `apps/api/lib/admin.ts`: `adminActor` (user id or null for the API key, IP from `auditIp`: `X-Real-IP`, with the last `X-Forwarded-For` entry only outside production), `withAdminRateLimit` (sensitive limit per admin under `admin:<id>`, API key not counted), `csvResponse`, `readJson`, `routeId`.
- The Clerk delete runs through `withClerkRetry` (3 tries on 429, 5xx or network errors); a retry that gets 404 means the first try went through.
- `csv.ts` prefixes text starting with `=`, `+`, `-`, `@`, tab or CR with `'` (spreadsheet formula injection).

### Changes from laneta-server
- Delete is a soft delete after the Clerk delete (was a hard delete).
- The last superadmin can't be demoted.
- Admins can be unbanned (banning them is still refused).
- A user without a preferences row gets one (was 404 `User not found`).
- Audit rows are written with the change, in its transaction (were fire-and-forget afterwards).
- Audit rows without an admin get the "Internal" stand-in (the admin page crashed).
- `referredUsers` come from `referredBy` (`points: null`, `referredAt` = signup) instead of referral point transactions.
- The detail returns at most 100 watchlist items and 100 referred users (was all).
- The role and delete rate limit counts per admin (was per IP); internal API key calls aren't counted.
- CSV exports neutralize text that starts like a formula.
- `segment` is null and the `segment` list filter is ignored until email engagement is ported.

## Calls made by Claude
- Role, ban and preference changes audited inside their transaction; the delete audits after the Clerk and database steps (2026-12-07).
- Role changes serialized with an advisory lock, so the last-superadmin rule holds under concurrency (2026-12-07).
- Missing preferences rows created on override (2026-12-07).
- Detail watchlist capped at 100 (2026-12-07).
- Public exports trimmed to what the routes use (2026-12-07).
- Rate limit keyed per admin, not per IP, and skipped for the API key, as `proxy.ts` skips it (2026-12-08).
- Referred users capped at 100, like the watchlist (2026-12-08).
- Admin actions counted in their own `admin:<id>` bucket, not the `user:<id>` one `PATCH /api/user/me` uses (2026-12-08).

## Changelog
### 2026-12-15: worker job status, manual hot-game runs, dead users out of hot-game alerts
- **Why:** three admin pieces were still missing against laneta-server: `POST /hot-games/trigger` answered 501, the scheduler status in `system/health`, `watchlist/stats` and `hot-games` said "unknown", and hot-game bursts went to users in the `dead` engagement segment (laneta-server `emailService.js` `sendHotGameAlertBurst` left them out). **Asked by:** the user ("complete the missing parts that related to admin"; plan approved for all three).
- **Changed:**
  - The worker writes its job status to Redis `worker:status` every 15 s (60 s expiry, deleted on shutdown) and listens on `worker:cron:run` (`apps/worker/src/status-publisher.ts`, `trigger-listener.ts`; contract in `@laneta/core/admin-ops` `worker-status.ts`).
  - `system/health` `scheduler.topEvents` / `.digest`, `watchlist/stats` `scheduler` and `hot-games` `scheduler` now carry the job status in laneta-server's `getStatus()` shape; without a worker status: inactive, "Worker status not available".
  - `POST /hot-games/trigger`: 501 → 200 (run requested, audit row), 409 while running, 503 when no worker can take it.
  - Hot-game recipients: `NOT segmentWhere("dead", now, { sentEmailsOnly: true })`. The segment rules moved to `admin/segment-filter.ts` (re-exported by `engagement.ts`) so the email code doesn't import the admin services.
- **Commits:** `117274e`, `9ac9b3b`, `b1aeecc`, `6c51de6`.
- **Files:** `packages/core/src/admin-ops/worker-status.ts` (new), `admin-ops/service.ts`, `admin/segment-filter.ts` (new), `email/hot-game-alert.ts`, `apps/worker/src/{status-publisher,trigger-listener,index}.ts`, `apps/api/lib/{hot-game-alert-trigger,admin-hot-games}.ts`, `apps/api/app/api/admin/hot-games/{route,trigger/route}.ts`.
- **Tests:** worker 135 → 143 (`admin-bridge.test.ts`), core 698 → 711 (`worker-status.test.ts`, dead-segment case in `hot-game-alert.test.ts`), api 514 → 515 (503 cases; 501 test replaced).
- **Checked:** lint, build and the full suite (with Redis) ✅. Live: API and worker locally on the test database and a separate Redis db, worker `API_URL` pointed at a closed port so no email could go out. `system/health` showed the three jobs (hot-game-alerts' failed startup run as `lastExecution.success: false`); the trigger answered 200, the worker logged a manual run, `runs` went to 2 at once, one `hot_games.trigger` audit row; after stopping the worker the key was gone, the trigger answered 503 and health said unavailable.

### 2026-12-14: date-only `to` filter covers the whole day
- **Why:** found by the review of `campaign` (#71), which uses these filters; the user asked to fix every finding on its branch ("go ahead with all fixes on the relevant branch"). `to=2026-12-15` was midnight UTC, so the last day was left out of every admin list (laneta-server had the same bug).
- **Changed:** `packages/core/src/admin/filters.ts` `parseDateRange`: a date-only `to` is the end of that day (UTC); a full date-time is used as given. Test in `audit-stats.test.ts`.
- **Tests:** `pnpm lint` ✅; core 698, api 514 ✅.
- **Not logged here yet:** the suppression commits `4245f48`, `19d9bea`, `ef0e36a`, `247b781` (their own session's entry).
- **Commit:** `8eb7dc6`.

### 2026-12-10: audit writer for the admin rewards routes (from `admin-rewards`)
- **Why:** laneta-server writes an audit row (`logAdminAction`) on all 14 admin rewards writes. Branch `admin-rewards` held that work and is being retired. Merge order is #63 → #64 → #68: the entries now live with the routes (#64 already passes them to `rewardsAudit`; #63 passes its 7 to `tremendousAdminAudit.write`), both no-op hooks, and this branch owns the writer. **Asked by:** the user.
- **Changed:** `@laneta/core/admin` exports `recordAdminAction` and `AdminAction`. `lib/admin.ts` `adminAuditWriter(req, adminId)` returns `(db, action) => recordAdminAction(db, { adminId, ipAddress: auditIp(req) }, action)`. New `lib/admin-audit.test.ts` (2 tests: the row, and no row when the transaction rolls back).
- **To do when `main` (with #63 and #64) is merged into this branch, before #68 merges** (3 small edits, then `/verify`):
  1. `lib/rewards-admin.ts` `rewardsAudit(req, admin)` → `return adminAuditWriter(req, admin.id);` (drop `noopRewardsAudit`).
  2. `lib/tremendous-admin.ts`: `tremendousAdminAudit.write = (req, adminId, action) => adminAuditWriter(req, adminId)(prisma, action)`, and the sensitive limit key `user:<id>` → `adminRateLimitKey(id)` (one `admin:<id>` bucket for all admin actions).
  3. Port the AuditLog-row checks: `apps/api/app/api/admin/rewards/audit.test.ts` (#63's version captures entries through the hook; assert the rows instead, plus rewards station/task/bonus rows and the shared bucket). Reference: commit `a62e5ee` (the retired `admin-rewards` branch).

### 2026-12-10: the rest of the admin API (email, templates, segments, campaigns, moderation, ops)
- **Why:** the user asked for the admin service to match laneta-server's admin, and to implement the missing logic directly on this branch (no separate branches). **Asked by:** the user.
- **Changed:** +62 routes, 9 → 71 admin routes (rewards 25 and hot games 2 are on #32, #62 and #10). Email (4) + engagement segments, email templates (5), segments (8), campaigns (28), comment moderation and banned words (10), watchlist stats/items, online users, broadcast and system health (5). Core modules `admin` (engagement, email-ops), `email-templates`, `segments`, `campaigns`, `comments-admin`, `admin-ops`. The engagement `segment` is now live in users list and detail. `GET /stats` `onlineUsers` comes from the realtime gateway (0 until the worker).
- **Deviations from laneta-server:** segment path collision fixed (see MIGRATION.md); known conditions get 400/404/409 instead of a blanket 500; banned-word changes are audited; soft-deleted users excluded from audiences and lists; `/email/test` limited to the two ported templates; error bodies carry `success:false`.
- **Deferred to the worker (#34):** campaign delivery (dispatcher), scheduler cron, Resend-webhook counters, realtime gateway, scheduler health.
- **Tests:** core 298 → 408, api 272 → 322. `pnpm lint`, `pnpm test`, `pnpm build` ✅.
- **Files:** `apps/api/app/api/admin/**`, `apps/api/lib/{admin-outcome,email-template-cache,system-health}.ts`, `packages/core/src/{admin,email-templates,segments,campaigns,comments-admin,admin-ops}`, `packages/core/package.json`, `MIGRATION.md`, architecture doc.

### 2026-12-09: trends route removed with DailyStats
- **Why:** the user removed the daily stats snapshot and the `DailyStats` table from the new system (dropped on `remove-daily-stats`). The route only read that table, and would stop compiling once the model is gone. **Asked by:** the user.
- **Changed:** `GET /api/admin/stats/trends` (`{ days, snapshots }`) → removed, so it falls through to the 404. `getStatsTrends` removed from `@laneta/core/admin`. 10 → 9 admin routes. The admin app's trends chart has no backend.
- **Commits:** `e8dbf60` admin-core: remove GET /api/admin/stats/trends (DailyStats is being dropped); `2bd4bcd` admin-core: architecture - trends route removed
- **Files:** `apps/api/app/api/admin/stats/trends/route.ts` (deleted), `packages/core/src/admin/{stats,index}.ts`, `packages/core/src/admin/audit-stats.test.ts`, `apps/api/app/api/admin/routes.test.ts`, `MIGRATION.md`, `docs/architecture/current-architecture.md`.
- **Tests:** core 299 → 298 (trends clamp test removed); api 272 (the trends assertion removed from the stats/audit/search test).
- **Checked:** `pnpm lint` core and api ✅; `pnpm test` core 298, api 272 ✅.

### 2026-12-08: admin rate-limit bucket separated
- **Why:** checking the rate limit and retries after user-profile merged: `PATCH /api/user/me` counts its sensitive limit under `user:<id>`, the same key admin role changes and deletes used, so an admin's profile edits and admin actions shared one 10-a-minute limit (laneta-server shared one per-IP bucket across every sensitive route; the later admin features, campaigns and segments with ~30 sensitive routes, would make that worse). **Asked by:** the user ("make the admin bucket change and relevant fixes").
- **Changed:** `withAdminRateLimit` counts under `admin:<id>` (`adminRateLimitKey`). Same limit, same routes, API key still not counted.
- **Checked, no change needed:** a Redis failure or slow command (1s timeout) falls back to counting in memory, never a 500; the limit runs before any database or Clerk work; Clerk retries only on 429/5xx/network, at most 3 tries (~1.2s, Retry-After up to 2s), 404 on a retried delete = done.
- **Not changed (outside admin core):** Clerk SDK calls have no request timeout of their own, so a Clerk that accepts and then hangs holds every Clerk caller (webhook, `/me`, this delete) for Node's default timeouts. A fix belongs in `apps/api/lib/clerk.ts` for all callers, on its own branch.
- **Commits:** `ff173f4` admin-core: build log - main merged in again, PR description updated, `5a416ad` admin-core: admin actions get their own rate-limit bucket
- **Files:** `apps/api/lib/admin.ts`, `apps/api/app/api/admin/routes.test.ts`, `docs/architecture/current-architecture.md`, `MIGRATION.md`.
- **Tests:** api 271 → 272 (an exhausted `/me` limit doesn't block admin actions and the other way round; fails with the shared key). `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 299, api 272), `pnpm build` ✅.

### 2026-12-08: main merged in again (user-profile)
- **Why:** `main` moved 36 commits (user-profile merged) after the review fixes; the branch must contain the latest `main` before review. **Asked by:** the user ("yes, do both": merge `main` and update the PR description).
- **Merge:** `origin/main` at `ddd457f` merged in. One conflict, `docs/architecture/current-architecture.md`, resolved by keeping both (profile routes, `@laneta/core/profile` and its deferred PostHog events next to admin core). The `packages/core` summary row and the diagram now also list `profile`, which `main`'s copy left out. `packages/core/package.json` merged on its own (`./profile` and `./admin`).
- **Commits:** `3700a0e` admin-core: architecture, tracker and build log - review fixes, rate limit, Clerk retries, `b6c01d0` Merge origin/main into admin-core
- **Files:** the architecture doc; no admin code changed.
- **Tests:** db 2, redis 38, core 299, api 271. `pnpm lint` ✅, `pnpm test` ✅, `pnpm build` ✅.
- **PR:** #33's description rewritten to match the branch (rate limit and retries now in the PR, review fixes, current test counts).

### 2026-12-08: review fixes, rate limit and Clerk retries
- **Why:** a review for potential issues. **Asked by:** the user ("fix 1, 2 and 3a, and check the rate limit & retries -> only if needed").
- **Fixed:**
  - Audit IP: taken from `X-Real-IP` (Railway's edge) instead of the first `X-Forwarded-For` entry, which the client writes, so an admin could put any address in the audit log. Same rule as the rate limiter's `clientIp`, but the exact address.
  - CSV formula injection: user-entered text starting with `=`, `+`, `-`, `@`, tab or CR gets a leading `'` in the users and audit-log exports (laneta-server had the same gap).
  - `referredUsers` in the detail capped at the 100 newest (was unbounded).
- **Added (needed):** the sensitive rate limit (10 a minute) on role changes and deletes, as laneta-server had; it was deferred until Redis, which is on `main` now. Counted per admin, API key calls skipped. The Clerk delete now uses `withClerkRetry`, which `main` applies to every other Clerk call; without it a brief Clerk error returned 502.
- **Commits:** `879a5fa` admin-core: trusted audit IP, CSV formula guard, referred users cap, rate limit and Clerk retries
- **Files:** `apps/api/lib/admin.ts`, `apps/api/app/api/admin/users/[id]/route.ts`, `apps/api/app/api/admin/users/[id]/role/route.ts`, `apps/api/app/api/admin/routes.test.ts`, `packages/core/src/admin/csv.ts`, `packages/core/src/admin/csv.test.ts` (new), `packages/core/src/admin/users.ts`, `packages/core/src/admin/users.test.ts`, `docs/architecture/current-architecture.md`, `MIGRATION.md`.
- **Tests:** core 220 → 223 (CSV formulas, plain values, referred cap), api 222 → 227 (audit IP, IP in production, rate limit, refused requests not counted, Clerk retry). The API key audit test now expects the `X-Real-IP` address, not the forged first `X-Forwarded-For` entry. `pnpm lint` ✅, `pnpm test` ✅, `pnpm build` ✅.

### 2026-12-08: main merged in
- **Why:** bring the branch up to date with `main` (Clerk webhook order, signup emails, Resend webhook and unsubscribe, stacked-branch workflow). **Asked by:** the user ("pull the last main version to admin-core branch").
- **Merge:** `origin/main` at `f739990` merged in. Conflicts, all both-sides additions, resolved by keeping both: `packages/core/package.json` exports (`./email`, `./email-events`, `./admin`), the build-log index (admin core is now row 25) and `docs/architecture/current-architecture.md` (admin routes, package and deferred items added to `main`'s text; admin core no longer listed as in flight on this branch's copy). An earlier `main` merge on 2026-12-07 (`c7d4174`) had no conflicts and is logged here too.
- **Commits:** `14b68b6` admin-core: build log - this step is now PR #33, `c7d4174` Merge origin/main into admin-core, `80f974b` Merge origin/main into admin-core
- **Files:** the merge's conflict files above; no admin code changed.
- **Tests:** db 2, redis 38, core 220, api 222. `pnpm lint` ✅, `pnpm test` ✅, `pnpm build` ✅.

### 2026-12-07: PR #33 opened
- **Why:** dependency check passed. **Asked by:** the user ("yes, open the PR").
- **Changed:** status 🔵 branch only → 🟡 PR open (#33 → `main`); `MIGRATION.md` row `branch` → `pr`.
- **Commits:** `ec7d514` admin-core: MIGRATION.md - PR #33 open

### 2026-12-07: admin users, stats, trends, audit log and search
- **Why:** move the admin back office's core API from laneta-server. **Asked by:** the user ("plan admin-core transfer pls", "go ahead with your recommendations": soft delete, last-superadmin rule, unban admins, ignore `segment`, "Internal" stand-in, referred users by `referredBy`).
- **Changed:** 10 `/api/admin` routes now exist on the new API.
- **Commits:** `878f3b3` admin-core: admin users, stats, trends, audit log and search
  `757f557` admin-core: architecture - admin routes, @laneta/core/admin, audit log
  `0725469` admin-core: MIGRATION.md - admin core on branch, rest of admin.js split out
- **Files:** `packages/core/src/admin/*` (new), `packages/core/package.json` (`./admin`), `apps/api/app/api/admin/**` (new), `apps/api/lib/admin.ts` (new), `docs/architecture/current-architecture.md`, `MIGRATION.md`.
- **Tests:** core 122 → 142 (`admin/users.test.ts`, `admin/audit-stats.test.ts`), api 84 → 96 (`app/api/admin/routes.test.ts`).
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, core 142, api 96), `pnpm build` ✅.

### 2026-12-13: `main` merged in (sports #10)
- **What:** `origin/main` (`37269e8`, sports #10) merged into the branch. **Who asked:** the user ("update main version & resolve conflicts in all of the branches").
- **Conflicts:** `apps/api/app/api/admin/hot-games/route.ts` and `trigger/route.ts` (add/add: `main`'s routes kept, as the user chose; this branch's `packages/core/src/admin-ops/hot-games.ts`, its `admin-ops` exports and `app/api/admin/hot-games.test.ts` removed), `docs/architecture/current-architecture.md` (sports and admin rows combined; the `HotGamesAdminGateway` row removed), `MIGRATION.md` admin row updated. After the merge, `core` did not type-check: `main` dropped `EmailLog.recipient`. `0cc50c2`: the email-log search matches the user's email instead, the `recipient` sort key and CSV column are gone (`userEmail` stays), campaign `EmailLog` rows no longer carry it; tests updated.
- **Commits:** `bb72f5a` (merge), `0cc50c2` (fix).
- **Checked:** `pnpm lint`, `test`, `build` for the whole repo: db 2, redis 38, sports 269, core 437, api 452, all passing.

### 2026-12-13: comment status keeps the parent's reply count
- **What:** `setCommentStatus` (`PATCH /api/admin/comments/:id/status`) now lowers the parent's `repliesCount` when a reply becomes removed and raises it when a removed reply is approved; repeating a status or approving a flagged reply leaves it alone. The change is a conditional update in the same transaction, so concurrent admins can't move the count twice. laneta-server never adjusted it, so the count shown on the client drifted after admin removals. **Who asked:** the user (comments review follow-up, PR #57).
- **Tests:** api `ops.test.ts` +1 (remove, repeat, restore, repeat, approve flagged, remove flagged).
- **Checked:** `pnpm turbo run lint test` ✅ (11 of 11 tasks).
- **Follow-up (done 2026-12-13, see below):** once `comments` (#57) is on `main`, the banned-word routes must clear `@laneta/core/comments`' filter cache.

### 2026-12-13: `main` merged in again (worker #34, watchlist #28)
- **What:** `origin/main` (`4c64f0f`) merged in, bringing `@laneta/core/realtime`, the BullMQ email queue and the worker. **Who asked:** the user ("merge the last version of main into admin").
- **Conflicts:** `packages/core/package.json` (both export lists kept), `docs/build-log/README.md` (this step's row and `main`'s worker row), `docs/architecture/current-architecture.md` (admin and worker sections combined).
- **Commit:** `030c9e0`.

### 2026-12-13: admin parity with the old admin app (realtime, system health, hot games, paging)
- **Why:** a check of every endpoint and field the old admin app (`laneta-admin-main`) reads against this branch found these gaps. **Asked by:** the user ("fix all you need in admin branch itself").
- **Realtime (`0474145`):** the no-op `RealtimeAdminGateway` default is replaced by `realtimeAdminGateway` on `@laneta/core/realtime`: online users and socket counts from presence in Redis (`getSocketCountsByUser`, one read), connection count, broadcast = `notification` to everyone (recipientCount = users online). `recordAdminAction` now announces each AuditLog row with `audit:action` to the admin room. Inside `withAuditEvents`, which `withRole` wraps around every handler, the events wait until the handler has finished (its transactions committed) and go out only for a 2xx response; a thrown handler or error response drops them; a failing publish never fails the request. Payload `{ id, action, targetType, targetId, adminId, createdAt }` (the admin app only refetches the log).
- **System health (`aa179da`):** the admin app's System page read `scheduler.topEvents.isActive` and `scheduler.digest.schedule` without null checks, so `{ available: false }` crashed it. `scheduler` now has that shape (`SCHEDULER_STATUS_UNKNOWN`: not active, not running, status unknown) until the worker publishes cron status. `emailQueue` has real counts (`getEmailQueueCounts` in `@laneta/core/email-queue`: waiting, active, completed, failed), `{ available: false, reason }` without REDIS_URL, `{ available: false, error }` when Redis is unreachable.
- **Hot games (`29714a4`):** each game also carries `event_id`, `league_name`, `sport_code`, `event_start_time` (the page's columns and row keys were blank/undefined); the service's names stay.
- **Comment moderation paging (`80d1e0c`):** the three cursor-paged lists sort by `createdAt`/`updatedAt` then `id`, so rows with the same timestamp can't be skipped or repeated across pages (a flaky test caught it).
- **Tests:** core 540 → 556 (`realtime/presence.test.ts`, `admin-ops/gateway.test.ts`, `admin/audit-events.test.ts`, email-queue counts), api 485 → 493 (`ops.test.ts`: health shape and queue counts, `audit:action` sent after a committed change and not on a failed request; paging with tied timestamps). `pnpm lint`, `pnpm test`, `pnpm build` ✅.
- **Left for other branches:** scheduler status and the hot-games scheduler card and trigger (worker publishes cron status; manual run), `tremendous:order:updated` and Tremendous audit rows (#63), rewards `audit:action`, bonus/task validation, rate limit, referred-user points and the `rewards_program` template (#64).

### 2026-12-13: campaigns and saved segments moved to the `campaign` branch
- **Why:** campaign delivery (dispatcher, scheduler, worker results, webhook counters) is not on this branch, so merging #68 as it was would put 28 campaign routes on `main` whose send leaves every recipient `queued`. Campaigns and the saved segments that only serve them now land together with delivery on `campaign` (#71), which merges after this PR. **Asked by:** the user ("transfer the campaign relevant data from admin to campaign service").
- **Removed:** `packages/core/src/campaigns/**`, `packages/core/src/segments/**` (with their tests and `test-support.ts`), `apps/api/app/api/admin/campaigns/**` (28 routes), `segments/from-config`, `segments/[id]/preview`, `segments/[id]/refresh-count`, the `./campaigns` and `./segments` exports, `outcomeError` and `NEEDS_ADMIN_USER` from `lib/admin-outcome.ts` (only those routes used them).
- **Kept, moved:** the engagement half of the segments module. `getEngagementCounts`, `listEngagementUsers` and `isEngagementSegment` now live in `@laneta/core/admin` (`engagement.ts`). `GET /segments` answers only the engagement counts; `GET /segments/:segment` lists an engagement segment's users and answers 400 `Invalid segment. Must be: active, cooling, dead` for anything else, as laneta-server did. `?type=custom`, saved-segment ids and the write routes come back with `campaign`.
- **Tests:** core 556 → 465 (campaign and segment suites moved; engagement counts and list tests moved into `admin/engagement.test.ts`), api 493 → 475 (campaign route suite moved; `segments/routes.test.ts` keeps access, counts, list and the 400). `pnpm lint` ✅, core and api `pnpm test` ✅.
- **Fix:** the moved engagement list test expected the older of two users first with `limit=1`; it passed only when both got the same timestamp. It now searches one user by name (`857d746`, 3 runs ✅).
- **Commits:** `d69ca3f`, `3c20659` (docs), `857d746`.

### 2026-12-13: `main` merged in (comments #57); banned-word changes clear the comment filter's cache
- **What:** `origin/main` (`107e207`) merged in (`671149d`); the only conflict was the architecture doc (rows from both sides kept; `segments` is no longer a core module here). **Who asked:** the user ("resolve conflicts").
- **Fix (`b3f4018`):** `comments` #57 compiles its own banned-word matcher (`@laneta/core/comments` `invalidateBannedWordsCache`), separate from this branch's `comments-admin/word-filter.ts` cache. Adding or removing a word through `/banned-words` only cleared the admin cache, so the player comment filter kept the old list for up to its cache time (laneta-server had one shared cache). `invalidateBannedWordCache` now clears both. Test: `comments-admin/word-filter.test.ts` (fails without the fix).
- **Checked:** `pnpm lint`, `test`, `build` ✅ (core 680, api 514, worker 103).

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/admin/users.ts` | list, CSV, detail, role, ban, preferences, delete, search |
| `packages/core/src/admin/audit.ts` | audit writer and reader |
| `packages/core/src/admin/stats.ts` | stats |
| `packages/core/src/admin/filters.ts`, `csv.ts` | query parsing, CSV |
| `apps/api/lib/admin.ts` | actor, CSV response, body and id helpers |
| `apps/api/app/api/admin/**/route.ts` | the 10 routes |
| `bb72f5a` | Merge of `main` (sports #10): conflict resolution, admin's hot-games gateway removed |
| `0cc50c2` | Email logs and campaign sends without `EmailLog.recipient` |
| `030c9e0` | Merge of `main` (worker #34, watchlist #28) |
| `80d1e0c` | Comment moderation paging: id tie-breaker |
| `0474145` | Realtime gateway on `@laneta/core/realtime`, `audit:action` after each request |
| `aa179da` | System health: email queue counts, scheduler shape |
| `29714a4` | Hot games: laneta-server's field names too |
| `packages/core/src/admin-ops/worker-status.ts` | Worker status contract: `publishWorkerStatus`, `readWorkerStatus`, `requestCronRun`, `legacySchedulerStatus` |
| `apps/worker/src/status-publisher.ts`, `trigger-listener.ts` | Publish `worker:status`; run `hot-game-alerts` on a `worker:cron:run` request |
| `packages/core/src/admin/segment-filter.ts` | Engagement segment rules and `segmentWhere` (with `sentEmailsOnly`), shared with the hot-game email |

- No new dependencies.
- Tests scope their data by a unique token or their own ids, because other workspaces' tests share the database.
- Commits (oldest first):
  - `878f3b3` 2026-12-07 admin-core: admin users, stats, trends, audit log and search
  - `757f557` 2026-12-07 admin-core: architecture - admin routes, @laneta/core/admin, audit log
  - `0725469` 2026-12-07 admin-core: MIGRATION.md - admin core on branch, rest of admin.js split out
  - `ec7d514` 2026-12-07 admin-core: MIGRATION.md - PR #33 open
  - `14b68b6` 2026-12-07 admin-core: build log - this step is now PR #33
  - `c7d4174` 2026-12-07 Merge origin/main into admin-core
  - `80f974b` 2026-12-08 Merge origin/main into admin-core
  - `8e073ba` 2026-12-08 admin-core: build log - main merged in
  - `879a5fa` 2026-12-08 admin-core: trusted audit IP, CSV formula guard, referred users cap, rate limit and Clerk retries
  - `3700a0e` 2026-12-08 admin-core: architecture, tracker and build log - review fixes, rate limit, Clerk retries
  - `b6c01d0` 2026-12-08 Merge origin/main into admin-core
  - `ff173f4` 2026-12-08 admin-core: build log - main merged in again, PR description updated
  - `5a416ad` 2026-12-08 admin-core: admin actions get their own rate-limit bucket
  - `e8dbf60` 2026-12-09 admin-core: remove GET /api/admin/stats/trends (DailyStats is being dropped)
  - `2bd4bcd` 2026-12-09 admin-core: architecture - trends route removed

## Verification
- `pnpm lint`, `pnpm test` (db 2, redis 40, sports 269, worker 143, core 711, api 515, with `TEST_REDIS_URL` set) and `pnpm build` pass (2026-12-15).
- Live (2026-12-15): worker job status in `system/health` and `watchlist/stats`, `POST /hot-games/trigger` 200 → manual run on the worker → audit row, 503 once the worker stopped (details in the Changelog).
- Route tests cover access (401, 403, superadmin-only, API key), every error string above, the Clerk 404, 500 and retry cases, the rate limit, the audit IP, and a ban blocking the user's next `/api/user/me` (403).
- Not checked against the real admin app yet (needs a deployed API).

## Open issues & follow-ups
- `lastExecution.success` comes from the job's `lastError`, which a later skip with a lock error also sets; and a scheduled run's end is published on the next 15 s tick, so a trigger in that window can get a stale 409.
- Clerk SDK calls have no request timeout (all callers; fix in `lib/clerk.ts` on its own branch).
- Found in review, not changed: the delete's staff check runs before the Clerk call, outside a transaction (a target promoted at that moment is still deleted in Clerk); the delete's audit row is written after the soft delete, not with it; audit-log `search` and `adminId` can't select API key ("Internal") rows; a ban only blocks the API, so the worker's sockets and the Telegram bot must check `isBanned` when they move.
- The rest of `routes/admin.js` (see the tracker).
- Shared-file overlap with open PRs: `packages/core/package.json` (#7, #26, #27, #28, #30, #32), `MIGRATION.md`, the architecture doc and the build-log index.
