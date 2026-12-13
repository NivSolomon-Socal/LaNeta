# Analytics: PostHog events from `apps/api`

| | |
|---|---|
| **Status** | 🟡 draft PR |
| **Branch** | `analytics` |
| **PR** | [#72](https://github.com/NivSolomon-Socal/LaNeta/pull/72) → `main` (draft) |
| **Dates** | started 2026-12-13 |
| **Last updated** | 2026-12-13 |
| **Last logged commit** | `be04a8d` analytics: tests never use a real PostHog key; build log links the PR |
| **Tests** | analytics 12, api 394 (2026-12-13) |
| **Depends on** | nothing (branched from `main`). Watchlist, comments and rewards events come with those branches |

## Why
laneta-server sent product events and exceptions to PostHog (exceptions are not carried over: see Calls made by Claude) from `configs/posthog.js`. The routes already ported to `main` carry "Not ported yet: PostHog …" notes. The user chose to keep the **same PostHog project** and carry over all server events, so dashboards and funnels continue unbroken.

## Goals
1. One shared PostHog client for the monorepo, a no-op without a key (local runs and tests need none).
2. The 7 events whose routes are on `main` sent with laneta-server's names and properties; the other 8 typed and ready.
3. Analytics can never slow down or fail a request.
4. Few events lost at a deploy.

## Anti-goals
- The browser SDK (`apps/client`, landing page) and the Telegram bot events: they move with those apps.
- Changing `withAuth`, or adding a database column.

## Design
- `packages/analytics` (`posthog-node` 6.9.0): `getAnalytics()`, typed `EventMap`, `trackSignup`, `claimOnce`.
- `apps/api/lib/analytics.ts`: `trackLoginOnce` reads the session id from the already verified token's `sid` claim, so `withAuth` is untouched; Redis `SET NX EX 3600` on `posthog:logged_in:<sid>` (laneta-server's key).
- `apps/api/instrumentation.ts`: best-effort flush on SIGTERM/SIGINT. Next.js exits on SIGTERM without waiting, so the client sends every second (`flushInterval: 1000`).
- Events are sent after the work succeeded, from the route handlers.

## Calls made by Claude
- **No `email` on events**; it stays on the person profile (identify). `user_profile_updated` sends field names plus non-personal values, not name, phone or accounts. Parity would have put personal data in event properties.
- `user_signed_up` is sent by whichever path creates the row (webhook `user.created`, `user.updated`, or `GET /me`), as the signup emails are; laneta-server only had the webhook.
- No exception capture in PostHog: routes catch their own errors (an `onRequestError` hook would almost never fire) and errors go to Sentry (`errors` branch), so a hook here would double-report. `captureException` stays in the client for later. Autocapture off.
- The 15 events, not the "17" in the plan: 17 was laneta-server's call sites (some are the same event).

## Ops
1. Set `POSTHOG_API_KEY` and `POSTHOG_HOST` (`https://eu.i.posthog.com`, the ingestion host) in the new environment, with laneta-server's values.
2. While both servers run, every user action is sent once per server that handles it: compare counts per event before cutover.
3. `distinctId` is the database user id, as in laneta-server.

## Changelog
### 2026-12-13: first version
- **Why:** the user asked to transfer PostHog (same project, all events). **Asked by:** the user.
- **Commits:** `4c490a2` analytics: @laneta/analytics (PostHog), user and webhook events, exception capture; `fd60465` analytics: architecture and tracker
- **Files:** `packages/analytics/**`, `apps/api/lib/analytics.ts`, `apps/api/instrumentation.ts`, five routes, `apps/api/app/api/analytics-events.test.ts`, `apps/api/.env.example`, `MIGRATION.md`, `docs/architecture/current-architecture.md`
- **Tests:** analytics 12, api 394.
- **Checked:** `pnpm lint`, `pnpm test` ✅.

### 2026-12-13: review fixes
- **Why:** review found Next.js exits on SIGTERM before PostHog's final flush, and that `onRequestError` would almost never fire (routes catch their own errors) and would double-report with Sentry. **Asked by:** the user.
- **Changed:** `flushInterval` 10 s → 1 s; `onRequestError` removed; docs updated.
- **Commits:** `c2ab123` analytics: flush every second; no exception capture in PostHog (errors go to Sentry)
- **Files:** `packages/analytics/src/client.ts`, `apps/api/instrumentation.ts`, `MIGRATION.md`, `docs/architecture/current-architecture.md`
- **Tests:** unchanged (analytics 12, api 394).
- **Checked:** `pnpm lint`, `pnpm test` ✅.

### 2026-12-13: test guard, PR link
- **Why:** a developer with `POSTHOG_API_KEY` exported would send real events from the unmocked route tests. **Asked by:** the user.
- **Changed:** `apps/api/vitest.config.ts` sets `POSTHOG_API_KEY: ""`; this file and the index link #72.
- **Commits:** `be04a8d` analytics: tests never use a real PostHog key; build log links the PR
- **Files:** `apps/api/vitest.config.ts`, `docs/build-log/`
- **Tests:** unchanged (analytics 12, api 394); the events test also passes with a key exported.

## Implementation
| Path | Role |
|---|---|
| `packages/analytics/src/{client,events,signup,once}.ts` | Client, event types, signup helper, session claim |
| `apps/api/lib/analytics.ts` | `trackLoginOnce` |
| `apps/api/instrumentation.ts` | Shutdown flush, exception capture |
| `apps/api/app/api/{user/me,user/onboarding,user/tracking,user/alerts/toggle,webhooks/clerk}/route.ts` | Event calls |
- Commits, oldest first:
  - `4c490a2` 2026-12-13 analytics: @laneta/analytics (PostHog), user and webhook events, exception capture
  - `fd60465` 2026-12-13 analytics: architecture and tracker
  - `c2ab123` 2026-12-13 analytics: flush every second; no exception capture in PostHog (errors go to Sentry)
  - `be04a8d` 2026-12-13 analytics: tests never use a real PostHog key; build log links the PR

## Open issues & follow-ups
- Comments (4 events), watchlist (3) and rewards (1): call `track` when those routes land (the types exist).
- Browser SDK, `/ingest` rewrites and the `ph_did` handoff come with `apps/client`.
