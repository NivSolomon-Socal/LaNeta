# Hot-game alerts: the worker emails new hot games, read from `/api/top-events`

| | |
|---|---|
| **Status** | ✅ merged into `worker` (ships with #34) |
| **Branch** | `hot-game-alerts` |
| **PR** | none of its own; merged into `worker` 2026-12-09, reaches `main` with [#34](https://github.com/NivSolomon-Socal/LaNeta/pull/34) |
| **Dates** | started 2026-12-09 |
| **Last updated** | 2026-12-09 |
| **Last logged commit** | `cd37736` hot-game-alerts: a failed startup run no longer loses the first alert; errors name the URL and reason |
| **Tests** | core 328, worker 60 (real Redis and the test database), api 254, redis 40, db 2 (2026-12-09) |
| **Depends on** | `worker` (#34, open, now including the email queue); at runtime `GET /api/top-events` from `sports` (#10, open) |
| **Stacked on** | was stacked on `worker` (#34); merged into it 2026-12-09 |

## Why
laneta-server's `topEventsScheduler` did two things: picked the hot games with its own AI, and emailed users about the games it had just added (`sendHotGameAlert` → `sendHotGameAlertBurst`). The AI part now lives in the La Neta sports service, which keeps its own list of hot games. The alert part had no home: nothing in the new system emails users about new hot games.

It needs the worker's cron runner and email queue (only on `worker`, #34) and the hot games (only on `sports`, #10). A branch may be stacked on one unmerged branch only, so the job reads the hot games from our own API over HTTP and imports nothing from `@laneta/sports`.

## What we verified (2026-12-09)
- laneta-server's cron expression is `0 9 * * 1,4` (Monday and Thursday, 09:00 Mexico City). Its comments and `getStatus()` say "twice daily at noon and midnight"; the code doesn't. At startup it ran only when its hot-games list was empty, and that run emailed every game it found.
- `sendHotGameAlert` builds an in-app notification object and never sends it: users only ever got the email. The email went through the BullMQ `email` queue in batches of 100, to users with `alerts` and `sportsAlerts` on, minus the "dead" engagement segment.
- The template's team badges and odds rows need fields (`homeTeam`, `oddsHome`, …) the alert never passed, so they never rendered.
- `isWithinDayRange` counts calendar days in the server's time zone (UTC on its hosts): games 3 to 7 days out.
- Live `GET /api/top-events` (sports service, 2026-12-09): `hotGames` has 58 games with `id` (string), `name`, `start_time`, `league`, `excitement_score`, `reason`, `selected_at`; the service updates the list at 00:00 and 12:00 UTC and mostly picks games 6-7 days ahead; no `recommended_bet`.

## Goals
1. Users with `alerts` and `sportsAlerts` on get one email per run listing the new hot games, as before.
2. A game is never emailed twice.
3. Deploying the worker never emails the whole existing list, and a failed startup run doesn't cost the first alert.

## Non-goals
- Picking hot games (the sports service does it).
- Watchlist odds-movement alerts (`oddsWatchlistScheduler`, needs `watchlist` #28) and the admin hot-games endpoints and manual trigger (need `admin-core` #33).
- The in-app notification (dead code in laneta-server).

## Anti-goals
- The worker talking to the sports service directly: the API stays its only client, and the worker reuses its 900 s cache.
- Re-sending after a partial failure.

## Approaches
**Where the hot games come from:** import `@laneta/sports` (needs `sports` too: a second unmerged base) vs. **GET `/api/top-events` with `X-API-Key` (picked, plan approved by the user).**

**Knowing which games are new:** laneta-server knew because it built the list. **A Redis set of the ids already alerted (picked)**; the alternative, `selected_at` after the last run, misses games when a run fails or is skipped.

**Email path:** send one by one now, copy the batch sender, or wait. **The user merged `email-queue` into `worker` instead**, so this branch uses `enqueueEmail({ batch })`, as laneta-server did.

## Design
### Worker (`apps/worker/src/jobs/hot-game-alerts.ts`)
- Cron job `hot-game-alerts`, `0 9 * * 1,4`, Mexico City (the runner's default), `runOnStart`.
- `fetchHotGames`: `GET <API_URL>/api/top-events?days=7&odds=false` with `x-api-key: INTERNAL_API_KEY` (skips the per-IP rate limit), 90 s timeout. Keeps games with an id, name and start time; numeric ids become strings. A non-2xx answer or a missing `hotGames` fails the run.
- After a successful run: `emitToAdmins("scheduler:completed", { scheduler: "topEvents", success: true, vendor, stats })`, as laneta-server did.
- The cron runner now passes `{ trigger: "start" | "schedule" | "manual" }` to `run`, so the startup run can tell itself apart even if the lock made it skip.
### Core (`@laneta/core/hot-games`)
- `runHotGameAlerts({ games, store, startup?, send? })`:
  - startup run with nothing recorded: record every listed game, email nothing (`mode: "seeded"`);
  - startup run after that: nothing (`"skipped"`);
  - any other run (scheduled, manual; also the first one if the startup run never recorded anything): `selectNewHotGames` (not alerted, 3-7 UTC calendar days out, top 10 by `excitement_score`), send, then record them (`"alerted"`). Recording comes after the send, so a failed send is picked up again by the next run (users of batches already queued then get the email twice).
- Store `redisAlertedGamesStore(redis, vendor)`: sorted set `hot-games:alerted:<vendor>` (member: game id, score: start time), pruned of games that started over a day ago; marker `hot-games:alerted:<vendor>:seeded`, separate so a pruned-empty set isn't taken for a first run.
- `sendHotGameAlertBurst(games, deps)`: recipients `ACTIVE` users with `alerts` and `sportsAlerts`; subject "Alerta: <name>" or "<n> Juegos Calientes" through `resolveSubject("hot_game_alert")`; preheader the game names; one `EmailLog` per user (`queued`, `contentJson { type, games }`), created with `createMany`; batches of 100 queued with the old tags and `List-Unsubscribe` headers. A batch that can't be queued marks its rows and the later ones `failed` ("not queued: …") and throws.
- Template `hotGameAlertContent`: laneta-server's markup and copy (hero, featured card for the top score, compact cards, CTA), times in Mexico City; links `<CLIENT_URL>/event/<id>` and the CTA are escaped. New shared helpers in `email/html.ts`: `ctaButtonHero`, `confidenceBar`, `PRIMARY_RGB`.
### Config (worker)
- New: `API_URL` (the API's internal URL), `INTERNAL_API_KEY` (same value as the API's). Also needed for the email: `UNSUBSCRIBE_SECRET`, and optionally `CLIENT_URL`, `EMAIL_LOGO_URL`.

Deliberate changes from laneta-server: the run at worker start records instead of emailing everything; a restart never emails; no "dead"-segment exclusion yet (segments aren't migrated); dead template branches not ported; links escaped.

## Ops, in order
1. Set `API_URL` on the worker only once `/api/top-events` (#10) is live on the API; until then the job isn't scheduled. Also on the worker, `API_URL`, `INTERNAL_API_KEY`, `UNSUBSCRIBE_SECRET` (laneta-server's value) and `CLIENT_URL`; `/api/top-events` (#10) live on the API.
2. The first worker start records the current list; the first emails go out at the next Monday or Thursday 09:00. If that start couldn't reach the API, the first scheduled run emails up to 10 games instead.
3. Turn off laneta-server's `topEventsScheduler` in the same release, or users get two emails.

## Calls made by Claude
- Schedule from the code (`0 9 * * 1,4`), not from laneta-server's comments; the plan had said noon and midnight (2026-12-09).
- The run at worker start records without emailing and later startup runs do nothing; a scheduled run with nothing recorded alerts (capped at 10), so a failed startup run doesn't lose the first alert (2026-12-09).
- `trigger` passed to cron jobs instead of a "first call" flag inside the job (2026-12-09).
- UTC calendar days for the 3-7 day window (2026-12-09).
- Dead template branches (teams, odds) not ported (2026-12-09).

## Changelog
### 2026-12-13: a repeat after a partly failed run doesn't email anyone twice
- **Why:** after recording games only once the send went through, a run that failed part way (some batches queued, then Redis down) was repeated by the next run, which emailed every user again, including those in the batches already sent. Checked with a throwaway end-to-end test: 3 of 11 users got two emails. **Asked by:** the user ("fix the issue ... duplication").
- **Changed:** each hot-game `EmailLog` now stores `contentJson.gameIds`. `sendHotGameAlertBurst` skips users who already have a queued or sent email (not `failed`) in the last 14 days whose `gameIds` contain all the games of this run, so a repeat only reaches the users whose batches failed. A new game in the list makes a new email for everyone (the set differs). The result's `recipients` counts only the users emailed.
- **Tests:** core 370 → 372: a repeat after a partly failed run emails each user exactly once across both runs; a failed earlier email, or an email about other games, doesn't block a new one.
### 2026-12-13: games are recorded after the send, not before
- **Why:** code review of #34 found that games were recorded before the email was sent, so any failure after that (recipient query, `EmailLog` insert, Redis down while queuing) meant those games were never alerted again. **Asked by:** the user ("fix the three important ones").
- **Changed:** `runHotGameAlerts` sends first and records the games only when the send went through. If the send throws, nothing is recorded and the next run picks the same games. Cost: a send that failed part way (some batches queued) emails those users again next run; this was chosen over losing the alert for everyone. laneta-server recorded first.
- **Tests:** the "records before sending" test became "records only after the send": a failed send leaves the games unrecorded, the next run alerts them.
### 2026-12-09: a failed startup run no longer costs the first alert; clearer API errors
- **Why:** review of the merged branch found two problems. If the startup run failed (API down at deploy), nothing was recorded, so the next scheduled run (Monday or Thursday 09:00) became the "first run" and only recorded, losing that day's alert. And a failed fetch logged just "fetch failed", with no URL or cause. **Asked by:** the user ("fix your recommended issues").
- **Changed:** with nothing recorded yet, only the run at worker start records the listed games without emailing; a scheduled or manual run alerts like any run (at most 10 games, 3-7 days out) and marks the store seeded. `fetchHotGames` errors now name the URL and the reason: `GET http://api…/api/top-events failed: fetch failed (ECONNREFUSED)`, `… failed: no answer within 90 s`, `… answered 503: …`; the API key is never in a message.
- **Commits:** `cd37736` hot-game-alerts: a failed startup run no longer loses the first alert; errors name the URL and reason
- **Tests:** core 327 → 328 (run: the two first-run tests became three, split by startup and scheduled), worker 57 → 60 (unreachable API, timeout, scheduled run with nothing recorded).
- **Checked:** the worker as a real process with an unreachable `API_URL`: `/health` shows `GET http://localhost:4999/api/top-events failed: fetch failed (ECONNREFUSED)`; SIGTERM exits 0.

### 2026-12-09: merged into `worker`; scheduled only when `API_URL` is set
- **Why:** the user chose to ship the alerts with the worker PR (one review, no stacking). Without a guard, #34 reaching `main` before #10 would make the job fail on every run, because `/api/top-events` wouldn't exist yet. **Asked by:** the user.
- **Changed:** the job was always registered → `buildCronJobs(env)` registers it only when `API_URL` is set (otherwise it logs why and skips it); `INTERNAL_API_KEY` missing with `API_URL` set still fails the run. The branch is merged into `worker` (fast-forward); #34 carries it.
- **Commits:** `5b06a19` hot-game-alerts: schedule the job only when API_URL is set
- **Tests:** worker 54 → 57 (registry 3).

### 2026-12-09: hot-game alerts in the worker
- **Why:** the alert half of `topEventsScheduler` had no home. **Asked by:** the user (approved the plan and the branch stacked on `worker` #34; chose to merge `email-queue` into `worker` first).
- **Changed:** nothing alerted users about hot games → a `hot-game-alerts` cron job in the worker, `@laneta/core/hot-games`, the hot-game email; cron jobs receive their trigger.
- **Commits:** `955abcf` hot-game-alerts: email new hot games from the worker (Mon/Thu 09:00), read from /api/top-events
- **Files:** `apps/worker/src/jobs/{hot-game-alerts,cron,index,registry}.ts`, `packages/core/src/hot-games/{select,store,run,index}.ts`, `packages/core/src/email/{hot-game-alert,html}.ts`, `packages/core/package.json`, tests.
- **Tests:** core 303 → 327 (select 5, run 7, Redis store 3, email 9); worker 43 → 54 (job 10, cron trigger 1).
- **Checked:** `pnpm turbo lint test build` 14/14 ✅; live run against a local production build of `sports` and the real sports service (below).

## Implementation
| Path | Role |
|---|---|
| `apps/worker/src/jobs/hot-game-alerts.ts` | The cron job, `fetchHotGames` |
| `apps/worker/src/jobs/cron.ts` | `CronRunContext` (`trigger`) |
| `apps/worker/src/jobs/registry.ts` | Registers `hotGameAlertsJob()` |
| `packages/core/src/hot-games/select.ts` | `selectNewHotGames`, `daysUntil` |
| `packages/core/src/hot-games/store.ts` | Redis and in-memory stores of alerted ids |
| `packages/core/src/hot-games/run.ts` | `runHotGameAlerts` |
| `packages/core/src/email/hot-game-alert.ts` | Template, subject, `sendHotGameAlertBurst` |
| `packages/core/src/email/html.ts` | `ctaButtonHero`, `confidenceBar`, `PRIMARY_RGB` |
- Libraries: none added.
- Commits, oldest first:
  - `955abcf` 2026-12-09 hot-game-alerts: email new hot games from the worker (Mon/Thu 09:00), read from /api/top-events
  - `2ce260f` 2026-12-09 hot-game-alerts: build log, architecture, MIGRATION row
  - `5b06a19` 2026-12-09 hot-game-alerts: schedule the job only when API_URL is set
  - `cd37736` 2026-12-09 hot-game-alerts: a failed startup run no longer loses the first alert; errors name the URL and reason

## Verification
- Core: calendar-day window and its ends, already-alerted and duplicate games, top 10 by score; first run seeds, startup skips, new games only, nothing new, a failed send not recorded (picked up again), pruning; the Redis store (marker, scores, pruning, vendors apart); the email against the test database: only subscribed `ACTIVE` users, tags, unsubscribe headers with a valid token, preheader, `EmailLog` rows, subject override, batches, rows marked `failed` when queuing fails, escaping, featured order, Mexico City time.
- Worker: request URL, key and timeout; game parsing; vendor fallback; API errors, naming the URL and the reason (refused, timed out, no key in the message); schedule; scheduled, startup and manual runs; missing settings fail the run without an admin event.
- Live (2026-12-09), the job against a local production build of `sports` (real sports service, local Redis, store keys under a test vendor): 1st startup run recorded 58 games and sent nothing; 2nd startup run skipped; a scheduled run found nothing new; after removing 2 in-window ids, the next run alerted exactly those 2 and Resend accepted the email to `delivered@resend.dev` (the only recipient; database writes faked); the run after that found nothing new. Cold `/api/top-events` took 3.8 s.
- Not exercised live: the real email queue and `EmailLog` writes (covered by tests), the Monday/Thursday schedule firing.

## Open issues & follow-ups
- Ships with #34. Merge order with #10 doesn't matter: the job stays off until `API_URL` is set.
- Exclude the "dead" engagement segment when Segments are migrated.
- Admin endpoints (`/admin/hot-games`, manual trigger) with `admin-core` #33: `runNow("hot-game-alerts")` is ready for them.
- For the service owner: when its list changes (seen: 00:00 and 12:00 UTC) and whether it will expose a "new games" signal.
