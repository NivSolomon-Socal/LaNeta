# Analytics: PostHog events that name the user, from `apps/api` and `apps/worker`

| | |
|---|---|
| **Status** | 🟡 draft PR |
| **Branch** | `analytics` |
| **PR** | [#72](https://github.com/NivSolomon-Socal/LaNeta/pull/72) → `main` (draft) |
| **Dates** | started 2026-12-13 |
| **Last updated** | 2026-12-15 |
| **Last logged commit** | `0eefb32` analytics: docs for the last events main can send |
| **Tests** | analytics 25, core 714, api 542, worker 155 (with `TEST_REDIS_URL`), sports 269, redis 40, db 2 (2026-12-15) |
| **Depends on** | everything on `main` up to #68 (merged in 2026-12-15). Telegram bot, Genius, rewards and client events come with those branches |

## Why
laneta-server sent product events to PostHog from `configs/posthog.js`, and the ported routes carried "Not ported yet: PostHog …" notes. The user wants to see exactly what each user did: every event must name the person (email) and the item it acted on ("which item was added", "which comment was liked"), not only a bare `user_signed_up`. The list of events is in `docs/posthog/event-catalog.md`; why we track and which funnels to build are in `docs/posthog/analytics-events.md`.

## Goals
1. Every server event carries the user's `user_id`, `user_email` and `user_full_name` (plus role, plan, days since signup), and TypeScript refuses an event without them.
2. Every event names the item it acted on (match, selection, comment and its author, email template, target user), and changes carry the old and new value.
3. Admin actions name both the admin and the user acted on.
4. Failures are events too (`*_failed`, `validation_failed`, `api_error`, `rate_limited`).
5. One shared client, a no-op without a key; analytics can never slow down or fail a request or a job.
6. A deleted account leaves no personal data in PostHog when person deletion is configured.

## Non-goals
- Browser events (`apps/client`), Telegram bot, Genius postbacks, rewards and campaign admin events: they come with those branches (catalog, "Built so far").

## Anti-goals
- The email in an event **name**: names stay the action (`watchlist_item_added`), so counts, funnels and alerts work across users.
- A request or job that fails or waits because of PostHog.
- A change to the weekly suppression logic (kept exactly as laneta-server).

## Approaches
**A. Email in the event name** (`watchlist_item_added_maria@…`). One event type per user: no funnel, count or alert can add up across users, and PostHog's event list grows with every user.
**B. Stable names, the person and the item in properties (picked).** Filter any event by `user_email`, and charts still work. Picked by the user (2026-12-15), after Claude recommended it.

## Design
### Package (`packages/analytics`)
- `trackUser(user, event, props)`: sends under `user.id` with the common properties (`context.ts` `userContext`). `trackAdmin(admin | null, target, event, props)`: the admin's common properties plus `target_user_id` / `target_user_email`; the internal API key is `distinct_id` `internal-api-key`. `trackSystem(event, props)`: no person (`laneta-system`), only `person_deleted`. There is no untyped `track`.
- `events.ts`: every event and its properties, `EventMap` (user events) and `AdminEventMap`.
- `server_app` (`api` / `worker`) marks which app sent an event. Not `source`: several events have their own `source`.
- `onceEvery`: view events at most once per user and item every 10 minutes (Redis `SET NX EX 600` on `posthog:once:<event>:<user>:<item>`); no Redis, no view event.
- `identifyUser`: refreshes the person profile (`$set`) after login, onboarding, profile and alerts changes. `trackSignup` also sets first-touch values (`$set_once`).
- `forgetUser`: with `POSTHOG_PERSONAL_API_KEY` and `POSTHOG_PROJECT_ID`, deletes the person and their events (`POST /api/projects/:id/persons/bulk_delete/`, `delete_events: true`) and sends the anonymous `person_deleted`; otherwise sends `user_deleted`.
- Comment and other user text: up to 500 characters on `comment_posted` / `comment_blocked`, 100-character excerpts elsewhere.

### API (`apps/api`)
- Signed-in routes call `trackUser(auth.user, …)` after the work. Before-values are read before a change (`findWatchlistItem`, the AuthUser's preferences, `findPerson` for admin targets).
- Public routes (sports, top events, comment pages): `lib/viewer.ts` `afterView` finds the signed-in viewer (`optionalUser`, token in the request) after the response is built, in the background; anonymous requests send nothing.
- `withAuth` (`lib/analytics-requests.ts`): `validation_failed` (400), `rate_limited` (429), `api_error` (other 4xx/5xx), `slow_request` (> 3 s) for every signed-in request; `auth_rejected_banned` for a banned user.
- Comments: `@laneta/core/comments` sends facts (ids, text, author id) through `CommentEffects.track`; `lib/comment-effects.ts` looks up the actor and author and sends the events, plus `comment_like_received` / `comment_reply_received` to the author.
- Email: Resend webhook deliveries send `email_delivered` / `_opened` / `_clicked` / `_bounced` / `_complained` under the recipient (`lib/analytics-email.ts`).

### Worker (`apps/worker/src/analytics.ts`)
- `setAnalyticsSource("worker")` at startup; queued events are sent before shutdown.
- odds-watchlist: `alert_sent` (socket / email), `alert_skipped` (throttled, netted_out, emails_off, send_failed), `watchlist_target_odds_reached`.
- Email queue consumer: `email_sent` / `email_send_failed` per email, read back from its EmailLog row; a hot-game alert also sends `hot_games_sent` and one `alert_sent` per game.
- Moderation: `comment_flagged_by_ai` under the author. Weekly suppression: `became_inactive` for each user a step turned alerts off for (read before and after; the step itself is unchanged).

### Config
- `POSTHOG_API_KEY`, `POSTHOG_HOST` (api and worker). Optional `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID`, `POSTHOG_APP_HOST` (default `https://eu.posthog.com`) for person deletion.

## Ops, in order
1. Set `POSTHOG_API_KEY` and `POSTHOG_HOST` on the API **and the worker** services (laneta-server's values, `https://eu.i.posthog.com`).
2. To erase deleted users from PostHog: create a personal API key with `person:write`, and set `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID` on the API.
3. While both servers run, events are sent once per server that handles an action: compare counts before cutover.
4. Dashboards on laneta-server's `user_profile_updated` properties (`time_zone`, `amount_to_bet`, …) must move to `changes.<field>.to`; `alerts_toggled` now has `alerts_enabled_from` / `_to` (was `alerts_enabled`); `comment_deleted` has `deleted_by` (was `deleted_by_admin`).

## Calls made by Claude
- Comment events carry the full text up to 500 characters; you didn't answer that question, so I used the catalog's default (2026-12-15).
- When person deletion is configured, `person_deleted` (no email) replaces `user_deleted`, since deleting the person also deletes its events (2026-12-15).
- `server_app` instead of `source` for the sending app, after a test caught the clash with `alerts_toggled.source` (2026-12-15).
- Sports views read the event name from the answer (feed `data.Sport…Ev.name`, neutral `data.event.name`); `null` when absent (2026-12-15).
- `became_inactive` comes from a before/after read around each suppression step, so the suppression code stays untouched (2026-12-15).
- No exception capture in PostHog (errors go to Sentry); `captureException` kept for later (2026-12-13).

## Changelog
### 2026-12-15: the last events `main` can send
- **Why:** the user asked whether every catalog event the code on `main` can produce was built; six were not. **Asked by:** the user.
- **Changed:** new `odds_feed_failed` and `top_events_empty` (system events, worker), `email_queued` (worker, `onEmailsQueued` listener in the core producer), `email_skipped` (hot-game `already_emailed` via `onSkipped` on `runHotGameAlerts` / `sendHotGameAlertBurst`; odds emails held back), `email_delivery_delayed` (Resend webhook, looked up by Resend id), `user_unsuppressed` (admin turns alerts back on). Removed from the event types, since nothing sends them: `campaign_step_sent`, `campaign_step_skipped`, `admin_banned_word_updated`.
- **Commits:** `158bdff`, `0eefb32`
- **Files:** `packages/analytics/src/events.ts`, `packages/core/src/email-queue/producer.ts`, `packages/core/src/{email/hot-game-alert,hot-games/run}.ts`, `apps/worker/src/{analytics,index}.ts`, `apps/worker/src/jobs/{hot-game-alerts,odds-watchlist}.ts`, `apps/api/lib/analytics-email.ts`, `apps/api/app/api/webhooks/resend/route.ts`, `apps/api/app/api/admin/users/[id]/preferences/route.ts`, `docs/posthog/event-catalog.md`
- **Tests:** core 712 → 714 (queued listener, skip callback), api 540 → 542 (delayed/opened webhook, unsuppressed), worker 149 → 155 (feed failed, top events empty, status parse, queued, skipped, odds email skipped).
- **Checked:** `pnpm lint` 9/9, `pnpm test` all green, `pnpm build` ✅.

### 2026-12-15: every event names its user and item; API and worker events from the catalog
- **Why:** the user asked that each event be specific: who (email) and what (which item, which comment), "as many events as you can", from `docs/posthog/event-catalog.md`. **Asked by:** the user.
- **Changed:** `track(distinctId, …)` → `trackUser` / `trackAdmin` / `trackSystem` with common properties; "no email on events" rule reversed (user's decision). 15 events → about 120 (catalog "Built so far"): account, onboarding, profile with old/new values, sports and watchlist views, watchlist, comments (incl. received likes/replies), email (webhook and queue), alerts, admin actions, friction from `withAuth`, worker jobs. Core: `deleteUserByClerkId` returns name and createdAt; `getWatchlist` also returns the expired rows; `findWatchlistItem`, `countUpcomingWatchlistItems`; comment analytics facts carry ids, text and author.
- **Commits:** `c6cff14`, `1818f5b`, `6e13fc8`, `78468ca`, `4ff235c`, `68f48ee`, `8030180`, `c9870e1`
- **Files:** `packages/analytics/src/**`, `apps/api/lib/{analytics,analytics-email,analytics-requests,viewer,comment-effects,auth}.ts`, about 50 route files, `apps/worker/src/analytics.ts` and jobs, `packages/core/src/{comments,watchlist,users}`, `docs/posthog/*`
- **Tests:** analytics 12 → 25, api 394 → 540 (most from `main`; `analytics-events.test.ts` rewritten: 25 tests), worker +6 (`src/analytics.test.ts`), core +1.
- **Checked:** `pnpm lint` (9 workspaces), `pnpm test` all green (one `odds-email-gate` flake inside the turbo run, untouched by this branch, passed 4 reruns), `pnpm build` ✅.

### 2026-12-15: `main` merged in
- **Why:** the branch was 153 commits behind; comments, admin, watchlist and the worker exist only on `main`. **Asked by:** the user (plan approved).
- **Changed:** conflicts in `docs/architecture/current-architecture.md` (main's text plus the analytics rows), `docs/build-log/README.md` (both rows kept; this step renumbered 37), `pnpm-lock.yaml` (main's, reinstalled).
- **Commits:** `338cd45` merge

### 2026-12-13: test guard, PR link
- **Why:** a developer with `POSTHOG_API_KEY` exported would send real events from the unmocked route tests. **Asked by:** the user.
- **Changed:** `apps/api/vitest.config.ts` sets `POSTHOG_API_KEY: ""`; this file and the index link #72.
- **Commits:** `be04a8d`

### 2026-12-13: review fixes
- **Why:** Next.js exits on SIGTERM before PostHog's final flush; `onRequestError` would almost never fire and would double-report with Sentry. **Asked by:** the user.
- **Changed:** `flushInterval` 10 s → 1 s; `onRequestError` removed.
- **Commits:** `c2ab123`

### 2026-12-13: first version
- **Why:** the user asked to transfer PostHog (same project, all events). **Asked by:** the user.
- **Commits:** `4c490a2`, `fd60465`
- **Tests:** analytics 12, api 394.

## Implementation
| Path | Role |
|---|---|
| `packages/analytics/src/client.ts` | Client: `trackUser`, `trackAdmin`, `trackSystem`, identify, alias, shutdown |
| `packages/analytics/src/context.ts` | Common properties, text caps |
| `packages/analytics/src/events.ts` | Every event and its properties |
| `packages/analytics/src/{person,signup,once}.ts` | Person profile and deletion, signup, once-per-window |
| `apps/api/lib/analytics.ts` | Login once per session, view events, admin helper, `findPerson` |
| `apps/api/lib/analytics-requests.ts` | Friction events from `withAuth` |
| `apps/api/lib/viewer.ts` | Signed-in viewer of public routes, event details from sports answers |
| `apps/api/lib/comment-effects.ts` | Comment events with actor and author |
| `apps/api/lib/analytics-email.ts` | Resend webhook and unsubscribe events |
| `apps/worker/src/analytics.ts` | Worker events |
- Commits, oldest first:
  - `4c490a2` 2026-12-13 analytics: @laneta/analytics (PostHog), user and webhook events, exception capture
  - `fd60465` 2026-12-13 analytics: architecture and tracker
  - `8c3e1f3` 2026-12-13 analytics: build log
  - `c2ab123` 2026-12-13 analytics: flush every second; no exception capture in PostHog (errors go to Sentry)
  - `0880d99` 2026-12-13 analytics: build log
  - `be04a8d` 2026-12-13 analytics: tests never use a real PostHog key; build log links the PR
  - `7824e05` 2026-12-13 analytics: build log
  - `338cd45` 2026-12-15 merge: origin/main into analytics
  - `c6cff14` 2026-12-15 analytics: PostHog event docs (why we track, full event catalog)
  - `1818f5b` 2026-12-15 analytics: every event names its user (trackUser, trackAdmin), full event list from the catalog
  - `6e13fc8` 2026-12-15 analytics: account, onboarding, profile, sports, top events, watchlist and subscription events name the user and the item
  - `78468ca` 2026-12-15 analytics: comment, email, unsubscribe and welcome-email events name the user, the comment and its author
  - `4ff235c` 2026-12-15 analytics: admin actions name the admin and the target user; friction events from withAuth; tests for the new event contract
  - `68f48ee` 2026-12-15 analytics: worker events (alerts, target reached, email sent/failed, hot games, AI flag, became_inactive) under the user they are about
  - `8030180` 2026-12-15 analytics: docs match the built events (server_app, person_deleted, built-so-far list), env examples for person deletion
  - `c9870e1` 2026-12-15 analytics: build log, architecture and tracker for events that name the user
  - `7aaca80` 2026-12-15 analytics: build log
  - `158bdff` 2026-12-15 analytics: odds_feed_failed, top_events_empty, email_queued, email_skipped, email_delivery_delayed, user_unsuppressed
  - `0eefb32` 2026-12-15 analytics: docs for the last events main can send

## Verification
2026-12-15: `pnpm lint` 9/9 ✅; `pnpm test` (with `TEST_REDIS_URL`) analytics 25, core 714, api 542, worker 155, sports 269, redis 40, db 2 ✅; `pnpm build` ✅ (the `instrumentation.ts` Edge-runtime warning about `process.once` predates this change). Not checked against a live PostHog project.

## Open issues & follow-ups
- Not run against a real PostHog project yet: check a few events in PostHog's live view after deploy.
- Person deletion needs `POSTHOG_PERSONAL_API_KEY` and `POSTHOG_PROJECT_ID` from the user.
- Volume: view events are limited to once per 10 minutes; watch the monthly event count against the plan (`docs/posthog/posthog-free-plan.md`, not on this branch).
- Client, Telegram bot, Genius, rewards and campaign events: on their branches (catalog, "Built so far").
