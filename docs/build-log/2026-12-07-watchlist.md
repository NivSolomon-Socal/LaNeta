# Watchlist: players watch selections and set target odds

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `watchlist` |
| **PR** | [#28](https://github.com/NivSolomon-Socal/LaNeta/pull/28) → `main` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-13 |
| **Last logged commit** | `73e3f12` merge main in (worker #34) |
| **Tests** | db 2, redis 40, sports 269, worker 100, core 408, api 414, all passing (2026-12-13, after merging `main` with worker #34) |
| **Depends on** | auth (#3, `withAuth`), db (#2, `WatchlistItem` model) |

## Why
The player app's `WatchlistContext` calls `laneta-server`'s `/api/watchlist` to watch an outcome (a "selection") of an upcoming event and optionally set target odds. The monorepo had no watchlist routes. The model was already in the schema, and nothing on `main` blocked the port. That made it the smallest unblocked player API piece (picked with `/next`).

## What we verified (2026-12-07)
- `laneta-server/routes/watchlist.js`, mounted at `/api/watchlist` in `server.js`. It has 4 routes behind `requireAuthentication` + `attachUser`. Its only side effects are PostHog events.
- `laneta-client-main/src/services/watchlist.ts` sends `{ eventId, eventName, sportCode, selectionName, currentOdds, targetOdds?, startTime }`. It encodes `selectionName` with `encodeURIComponent` once and reads `success`, `items`, `finished`, `item`, `error`.
- Old bugs found in the code:
  - The 10-item limit is checked before the upsert, so a user at 10 can't update a selection they already watch.
  - Count-then-write lets concurrent adds pass the limit.
  - Express decodes the path, and the route calls `decodeURIComponent` again. A name with `%` breaks or causes a 500.
- Next.js 16 decodes each dynamic segment once (`decodeURIComponent` in `next/dist/shared/lib/router/utils/route-matcher.js`).
- Other readers of `WatchlistItem`: `services/scheduler/oddsWatchlistScheduler.js` and counts in `routes/admin.js`. Neither is ported here.

## Goals
1. The same 4 endpoints, statuses, error strings and response shapes as laneta-server, so the client works unchanged.
2. A user never has more than 10 watched selections, even with concurrent requests.
3. A user at the limit can still update a selection they already watch.
4. Adding a watched selection again also refreshes its `eventName` and `startTime` (asked by the user).

## Non-goals
- PostHog events `watchlist_item_added`, `watchlist_item_removed` and `watchlist_target_odds_updated`. They move with analytics.
- The odds-movement checks and emails (`oddsWatchlistScheduler`). Ported on the `worker` branch (#34, `odds-jobs`), which reads `WatchlistItem` rows.
- The admin watchlist stats and items routes. They are admin routes in laneta-server (`routes/admin.js`); ported on the `admin` branch (#68).
- The Telegram `/watchlist` command and toggle. They use a separate table (`TelegramWatchlistItem`) and move with `apps/telegram-bot`.

## Anti-goals
- A user reading, changing or deleting another user's watchlist items.
- A soft-deleted or banned user changing a watchlist.

## Design
### API
All routes use `withAuth({ allowMissingUser: true })`. Every route returns these auth errors:

| Case | Status | Body |
|---|---|---|
| No token | 401 | |
| Signed in with Clerk, no database row | 404 | `User not found` |
| Soft-deleted user | 401 | |
| Banned user | 403 | |

The internal API key isn't accepted.

| Method | Path | Success | Errors |
|---|---|---|---|
| GET | `/api/watchlist` | 200 `{ success, items, finished }` | 500 `Failed to fetch watchlist` |
| POST | `/api/watchlist` | 201 `{ success, item }` | 400 `Missing required fields`, `currentOdds must be a number greater than 1`, `targetOdds must be a number greater than 1`, `startTime must be a valid date`, `Event has already started`, `Watchlist limit reached (max 10)`, `eventId must be a string or a whole number`, `eventId` / `eventName` / `selectionName` / `sportCode` `must be at most N characters`, `Request body must be JSON`; 500 `Failed to add to watchlist` |
| PATCH | `/api/watchlist/:eventId/:selectionName` | 200 `{ success, updated }`; `updated` is 0 when the selection isn't watched | 400 `targetOdds must be a number greater than 1 or null`, `Request body must be JSON`; 500 `Failed to update watchlist item` |
| DELETE | `/api/watchlist/:eventId/:selectionName` | 200 `{ success: true }`, also when the selection isn't watched | 500 `Failed to remove from watchlist` |

**How GET splits the list:**
- `items`: the event hasn't started yet. Soonest first.
- `finished`: the event started in the last 24 hours.
- Older items are deleted in the background. A failure there is only logged. The delete only removes rows that are still older than 24 hours, so a selection the user re-adds in the meantime (same row, new `startTime`) is kept.

**How POST validates:**
- The checks run in laneta-server's order: missing fields, then `currentOdds`, then `targetOdds`, then `startTime`.
- Missing means a falsy value, as before.
- `eventName`, `sportCode` and `selectionName` must now be strings. Before, other types reached Prisma and caused a 500.
- `eventId` can be a string or a number. It's stored as text.
- `startTime` can be an ISO string or epoch milliseconds.

### Core (`@laneta/core/watchlist`)
- `validation.ts`: zod schemas, `validateAddToWatchlist` and `validateTargetOdds`.
- `service.ts`: `getWatchlist`, `deleteWatchlistItems`, `addToWatchlist`, `updateTargetOdds`, `removeFromWatchlist` and `MAX_WATCHLIST_ITEMS = 10`. Every query filters on `userId`.
- `addToWatchlist` runs in one transaction:
  1. Locks the user's row with `SELECT … FOR UPDATE`, which also requires `status = 'ACTIVE'`.
  2. Checks the limit, but only when the selection is new.
  3. Upserts on `[userId, eventId, selectionName]`. An update sets `eventName`, `initialOdds`, `targetOdds` and `startTime`. `sportCode` keeps its first value.

### Data
No schema change. It uses `WatchlistItem` as it was migrated in `db`, with odds as `Float`.

### Deliberate changes from laneta-server
1. The limit only stops new selections.
2. Concurrent adds are serialized, so the limit holds.
3. Adding a selection again refreshes `eventName` and `startTime`.
4. Selection names are decoded once.

The user approved all 4 on 2026-12-07. Added on 2026-12-13 (approved by the user):

5. The limit counts events that haven't started. Finished ones no longer use up places. To keep that airtight, an event that has already started can't be added (400 `Event has already started`); finished items only come from time passing.
6. Text fields have a maximum length (`eventId` 200, `eventName` 500, `selectionName` 500, `sportCode` 50). The unique index on user, event and selection is a btree and Postgres refuses an entry over about 2.7 KB, which would have been a 500.
7. Whitespace-only text counts as missing (values are stored untrimmed, so they still match the feed's names). A numeric `eventId` must be a safe integer. `startTime` must fall between 1970 and the end of year 9999.

## Calls made by Claude
- On a re-add, `sportCode` isn't updated. An event doesn't change sport. (2026-12-07)
- A body that isn't JSON gets 400 `Request body must be JSON`, the same as onboarding. Express used to read it as `{}`. (2026-12-07)
- Non-string names get `Missing required fields` instead of laneta-server's 500. (2026-12-07)
- The expired-item cleanup on GET stays fire-and-forget. The API is a long-running Node server on Railway, so it finishes after the response. (2026-12-07)

## Changelog

### 2026-12-13: `main` merged in (worker #34)
- **What:** `origin/main` (`d377124`, worker #34 merged) merged into the branch. **Who asked:** the user ("resolve conflicts").
- **Conflicts (docs and exports only, no code):** `MIGRATION.md` (kept this branch's Watchlist row, took main's odds-movement alerts row; the row now says the job came from #34), `docs/architecture/current-architecture.md` (took main's worker, realtime, email-queue, hot-games and env content and added back the watchlist routes, the `@laneta/core/watchlist` module, CORS and `ALLOWED_ORIGINS`), `packages/core/package.json` (all exports kept: `./realtime`, `./email-queue`, `./hot-games`, `./watchlist`).
- **Commits:** `73e3f12` (merge).
- **Checked:** `pnpm lint`, `test`, `build` for the whole repo pass: db 2, redis 40, sports 269, worker 100 (32 skipped), core 408 (3 skipped), api 414. The skipped tests are the worker's and core's own; they are not watchlist tests.

### 2026-12-13: review fixes (limit, input checks, CORS)
- **Why:** a parity review against `laneta-server/routes/watchlist.js` found 5 points. **Asked by:** the user ("fix 1-5 and run tests", then "cors in #28").
- **CORS (`apps/api/lib/cors.ts`, `proxy.ts`):** `apps/api` had none, so the player app's browser calls were blocked. Same rules as laneta-server: origins from `ALLOWED_ORIGINS` (comma separated) or its default list, credentials allowed, same methods and headers. A preflight is answered in `proxy.ts` before the rate limit and isn't counted (as in laneta-server, where CORS ran first); an origin that isn't allowed gets 403 on preflight and no allow header otherwise. Responses to allowed origins carry the headers, the 429 too, so the app can read the error. It is in this PR at the user's request, although it covers every route.
- **Limit:** counts upcoming events only; adding an event that has started is refused (behaviour change 5 above). A finished selection watched again takes a place, so it is checked against the limit too.
- **Input:** length limits, whitespace-only text, whole-number `eventId`, `startTime` range (changes 6 and 7).
- **Decoding of `%`:** checked in the source, not changed: Next 16.4.6's route matcher runs `decodeURIComponent` once on each path segment (`shared/lib/router/utils/route-matcher.js`), as the handlers assume. The route test with `Más de 50% posesión` passes decoded params, as Next does.
- **Postman:** the two requests that added events in the past now expect 400 and the cleanup requests are gone; 4 validation requests added (86 requests). Not run: needs a server and a Clerk token.
- **Checked:** after `pnpm install --frozen-lockfile` and `prisma generate`: `pnpm lint`, `test` and `build` for the whole repo pass (db 2, redis 38, sports 269, core 344, api 414).
- **Commits:** `8a8b3bc` review fixes, `0f74a16` CORS, `03c5858` docs and Postman
- **Files:** `packages/core/src/watchlist/{validation,service,index}.ts` and tests, `apps/api/app/api/watchlist/route.ts` and test, `apps/api/lib/cors.ts` and test, `apps/api/proxy.ts` and test, `e2e/postman/generate-watchlist.mjs` and the generated collection.

### 2026-12-08: main merged in again (#7 user-profile)
- **Why:** `user-profile` (#7) merged into `main` and PR #28 had a conflict. **Asked by:** the user.
- **Merge:** `origin/main` at `ddd457f` merged in. One conflict, in `docs/architecture/current-architecture.md` (both sides added routes and a core module): kept `main`'s profile routes and `profile` module and added the watchlist ones back. `packages/core/package.json` exports (`./profile` and `./watchlist`) merged without a conflict.
- **Commits:** `ec62e20` Merge origin/main into watchlist
- **Tests:** db 2, redis 38, core 308, api 271; type-check clean; build lists both watchlist routes.

### 2026-12-08: main merged in; expired-item cleanup fixed
- **Why:** bring the branch up to date with `main` (email, Resend webhook and unsubscribe, Clerk webhook order, stacked-branch workflow), then a review for potential issues. **Asked by:** the user.
- **Merge:** `origin/main` at `f739990` merged in. Conflicts, all both-sides additions, resolved by keeping both: `packages/core/package.json` exports (`./email`, `./email-events`, `./watchlist`), the build-log index (watchlist is now row 25) and `docs/architecture/current-architecture.md` (watchlist routes, package and deferred items added to `main`'s text; watchlist no longer listed as in flight on this branch's copy).
- **Fixed:** GET's background cleanup deleted expired items by id only. If the user re-added an expired selection between the read and the delete, the upsert kept the row id and set a new `startTime`, and the cleanup then deleted the freshly watched selection. This race only exists since re-adding refreshes `startTime` (a deliberate change on this branch). `deleteWatchlistItems(userId, ids, now?)` now also requires `startTime` to be at least 24 hours before `now`.
- **Commits:** `3e8d8d3` Merge origin/main into watchlist, `a242128` watchlist: expired-item cleanup skips a selection re-added in the meantime
- **Files:** `packages/core/src/watchlist/service.ts`, `packages/core/src/watchlist/service.test.ts` (new test: an expired item re-added before the cleanup is kept), plus the merge's conflict files above.
- **Tests:** db 2, redis 38, core 232 (+1), api 227. The new test fails without the fix.
- **Found, not changed (waiting for the user):** Postman runs now send real emails, because `GET /api/user/me` sends the signup emails since `email` merged (a welcome email to a `+clerk_test@example.com` address that bounces, and the team notification) when `RESEND_API_KEY` is set; the 10-item limit also counts events that already started (as in laneta-server); text fields have no maximum length (as in laneta-server). Newman wasn't re-run after the merge (no local Postman environment with the Clerk secrets).

### 2026-12-07: k6 load test removed
- **Why:** the user decided to drop the k6 load tests; before deployment a flexible load test that covers many services will be built instead. **Asked by:** the user.
- **Changed:** removed `apps/api/load-tests/watchlist.k6.js` and the `load:watchlist` script. The load-tests README and `apps/api/package.json` are back to `main`'s version, so this step no longer touches them. The Postman collection stays. The fix branch for the shared k6 helper (`load-tests-fix`) was closed and deleted.
- **Commits:** `c7b73a0` watchlist: remove the k6 load test
- **Files:** `apps/api/load-tests/watchlist.k6.js` (deleted), `apps/api/load-tests/README.md` and `apps/api/package.json` (back to `main`), `docs/architecture/current-architecture.md`.
- **Tests:** unchanged (db 2, core 153, api 101).
- **Checked:** `git diff origin/main` shows no change to `apps/api/load-tests` or `apps/api/package.json` on this branch.

### 2026-12-07: Postman collection and k6 load test
- **Why:** the API checks offered after the PR was opened. **Asked by:** the user.
- **Changed:** added the checks only; no API code changed. Both found no bug in the watchlist.
  - **Postman** (`generate-watchlist.mjs` → `watchlist.postman_collection.json`, 85 requests in 6 folders): Setup, Auth, Happy path, Validation, Limit of 10, Teardown and deleted user. It creates one Clerk test user per run and deletes it at the end (peak 99 of the 100 users the dev instance allows). A banned user isn't covered here, because Postman can't set the flag; the route tests cover it.
  - **k6** (`watchlist.k6.js`, `pnpm load:watchlist`): a `lifecycle` scenario (one user per VU) and a `limit` scenario where users who watch 9 selections send 4 adds at the same moment. It fails if any user ends with more than 10 selections or if one add doesn't win exactly once per user.
- **Found:** the shared `userCreatedPayload` in `apps/api/load-tests/lib/webhook.js` has no email verification, so the webhook answers 200 and creates no user (it only creates users with a verified primary email). The new test uses its own payload with a verified email. The onboarding load test calls the same helper and is probably affected too; not changed here.
- **Commits:** `6ecb6a5` watchlist: Postman collection and k6 load test
- **Files:** `e2e/postman/generate-watchlist.mjs`, `e2e/postman/watchlist.postman_collection.json`, `apps/api/load-tests/watchlist.k6.js`, `apps/api/load-tests/README.md` (a watchlist section), `apps/api/package.json` (`load:watchlist`).
- **Tests:** unchanged (db 2, core 153, api 101).
- **Checked:** Newman against the local API: 85 requests, 104 assertions, 0 failed, in all 6 folders. k6 `smoke` against a production build: 970 requests, 0% failed, 860 of 860 checks, 5 of 5 limit races with exactly one winner; add p95 9.5 ms, list 4.7 ms, patch 3.9 ms, delete 3.3 ms, race 25 ms. The database had no test users or watchlist items afterwards. `load` and `spike` were not run.

### 2026-12-07: manual test
- **Why:** hands-on check requested by the user. **Asked by:** the user.
- **Changed:** nothing in the repo. With the API behind ngrok and a real Clerk token, add, add again, list, patch (a name with `%`), delete, and the 400 and 401 cases behaved as designed.

### 2026-12-07: PR opened
- **Why:** the branch passed verify and pr-check. **Asked by:** the user.
- **Changed:** opened [#28](https://github.com/NivSolomon-Socal/LaNeta/pull/28) against `main`.

### 2026-12-07: architecture doc and tracker
- **Why:** `/migrate` Phase 4. **Asked by:** the user (the approved plan).
- **Changed:** `docs/architecture/current-architecture.md` now lists the 4 watchlist routes, `@laneta/core/watchlist`, the deferred watchlist pieces and open PRs #26 and #27. The `MIGRATION.md` watchlist row is now `branch`.
- **Commits:** `1f22049` watchlist: architecture - watchlist routes and @laneta/core/watchlist; `09f00a8` watchlist: MIGRATION.md - watchlist on branch
- **Tests:** unchanged (docs only).

### 2026-12-07: first version
- **Why:** port the watchlist from laneta-server. **Asked by:** the user (via `/next`, then the approved plan).
- **Changed:** added the 4 routes and `@laneta/core/watchlist`, with the 4 deliberate changes above.
- **Commits:** `0c14549` watchlist: GET/POST /api/watchlist, PATCH/DELETE /api/watchlist/:eventId/:selectionName
- **Files:**
  - `packages/core/src/watchlist/*`: validation and service.
  - `packages/core/package.json`: the `./watchlist` export.
  - `apps/api/app/api/watchlist/route.ts`: GET and POST.
  - `apps/api/app/api/watchlist/[eventId]/[selectionName]/route.ts`: PATCH and DELETE.
- **Tests:** core 122 → 153 (+31: validation, the limit, concurrent adds, the time split, per-user isolation). api 84 → 101 (+17: statuses, error strings, auth, the time split and cleanup, names with spaces and `%`).
- **Checked:** `/verify` passed: install, prisma generate, type-check (4 workspaces), tests (db 2, core 153, api 101), build (both routes in the output). `/pr-check` passed: independent of other PRs, base `main`.

### 2026-12-13: `main` merged in (sports #10)
- **What:** `origin/main` (`37269e8`, sports #10) merged into the branch. **Who asked:** the user ("update main version & resolve conflicts in all of the branches").
- **Conflicts:** `MIGRATION.md` (this branch's Watchlist row, main's odds-movement alerts row), `docs/architecture/current-architecture.md` (sports and watchlist rows combined; 32 models, 33 migrations; the in-flight table no longer lists #10 or this branch), `docs/build-log/README.md` (main's copy: since `2f642f4` the branch's index had architecture text in place of steps 16-34).
- **Commits:** `ade5f86` (merge).
- **Checked:** `pnpm lint`, `test`, `build` for the whole repo: db 2, redis 38, sports 269, core 337, api 399, all passing.

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/watchlist/validation.ts` | zod validation with laneta-server's error strings and order |
| `packages/core/src/watchlist/service.ts` | DB work; the locked transaction for adds |
| `packages/core/src/watchlist/index.ts` | Public API |
| `apps/api/app/api/watchlist/route.ts` | GET and POST |
| `apps/api/lib/cors.ts`, `apps/api/proxy.ts` | CORS for the browser apps; preflight answered before the rate limit |
| `apps/api/app/api/watchlist/[eventId]/[selectionName]/route.ts` | PATCH and DELETE |
| `ade5f86` | Merge of `main` (sports #10): conflict resolution |

No new dependencies.

Commits:
- `0c14549` 2026-12-07 watchlist: GET/POST /api/watchlist, PATCH/DELETE /api/watchlist/:eventId/:selectionName
- `dc0466a` 2026-12-07 watchlist: build log
- `1f22049` 2026-12-07 watchlist: architecture - watchlist routes and @laneta/core/watchlist
- `09f00a8` 2026-12-07 watchlist: MIGRATION.md - watchlist on branch
- `6ecb6a5` 2026-12-07 watchlist: Postman collection and k6 load test
- `c7b73a0` 2026-12-07 watchlist: remove the k6 load test
- `a242128` 2026-12-08 watchlist: expired-item cleanup skips a selection re-added in the meantime
- `8a8b3bc` 2026-12-13 watchlist: review fixes - limit counts upcoming events, input checks, already-started events refused
- `0f74a16` 2026-12-13 watchlist: CORS for apps/api (ALLOWED_ORIGINS), preflight before the rate limit
- `03c5858` 2026-12-13 watchlist: docs and Postman collection for the review fixes
- `7b92d0f` 2026-12-13 watchlist: build log - correct the docs commit hash
- `73e3f12` 2026-12-13 watchlist: merge main in (worker #34)

## Verification
`/verify` on 2026-12-07 passed: db 2, core 153, api 101 tests; type-check and build clean. After `main` was merged in (2026-12-08, last at `ddd457f`): type-check and build clean, db 2, redis 38, core 308, api 271 tests pass. Newman (85 requests, 104 assertions) passes; see the Changelog. The k6 load test that was added here was removed.

## Open issues & follow-ups
- PostHog events wait for the analytics work. The odds scheduler is on `worker` (#34), the admin routes on `admin` (#68) and the Telegram watchlist moves with the bot (see Non-goals). Nothing else is missing from this branch (checked 2026-12-10).
- Postman runs send real signup emails when `RESEND_API_KEY` is set (since `email` merged): run without the key, or skip `+clerk_test` addresses. Waiting for the user's choice.
- Newman not re-run since `main` was merged in and the review fixes (2026-12-13); the collection was updated for them.
- `ALLOWED_ORIGINS` must be set in each Railway environment that serves a browser app, or the default list (laneta-server's) applies. Documented here, not yet in a deployment checklist.
