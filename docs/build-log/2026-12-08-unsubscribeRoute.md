# Unsubscribe route: `POST /api/unsubscribe` with laneta-server's signed links

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `ResendWebhook&unsubscribeRoute` (was `unsubscribeRoute`, merged in and deleted 2026-12-08) |
| **PR** | [#55](https://github.com/NivSolomon-Socal/LaNeta/pull/55) → `main`, with the Resend webhook (was #54, closed) |
| **Dates** | started 2026-12-08 · merged 2026-12-08 |
| **Last updated** | 2026-12-08 |
| **Last logged commit** | `10e30e3` unsubscribeRoute: build log - PR #54 opened |
| **Tests** | db 2, redis 38, core 179, api 152 (2026-12-08) |
| **Depends on** | email (#26, merged 2026-12-08: `@laneta/core/email` and its unsubscribe token), db-changes (`User.status`) |
| **Stacked on** | was stacked on `email` (#26); rebuilt from `main` after #26 merged on 2026-12-08, before the first commit |

## Why
Every email laneta-server sends, and the welcome email from step 1, links to `CLIENT_URL/unsubscribe?uid=&token=`. That page posts to `POST /api/unsubscribe`, which existed only in laneta-server. This is step 3 of the email feature (1: signup emails, #26; 2: Resend webhook, #27).

## What we verified (2026-12-08)
In the old code (`routes/unsubscribe.js`, `services/email/emailTemplates.js`):
- Public route, mounted before `clerkMiddleware`. Body `{ uid, token }`; the token is `createHmac('sha256', UNSUBSCRIBE_SECRET).update(String(userId)).digest('hex')`, the same as `@laneta/core/email`'s `generateUnsubscribeToken`.
- 400 `Missing uid or token`, 403 `Invalid token`, 404 `User not found`, 200 `{ success: true }`, 500 `Internal server error`.
- Sets `alerts`, `sportsAlerts`, `weeklyDigest` and `promotions` to false with `userPreferences.update`. `oddsAlerts` is not touched. A user without a preferences row got a 500 (`update` throws).
- No `status` filter: in the new schema a soft-deleted user's preferences are deleted, so the old code would answer 500 for them.

## Goals
1. A link from any email (old server or new) unsubscribes the user: same token, same four preferences off.
2. Same statuses and messages as laneta-server.
3. No sign-in needed; the token is the only proof.

## Non-goals
- The client `/unsubscribe` page: moves with `apps/client`.
- Cancelling scheduled emails: nothing is scheduled yet (the testimonial email is deferred).
- RFC 8058 one-click (`List-Unsubscribe-Post`): the header points at the client page, as in laneta-server.

## Anti-goals
- Unsubscribing a user with someone else's token, or with a token made with another secret (tested: 403, nothing changes).
- A 500 for a user who has no preferences row or was soft-deleted (tested).
- A fallback secret: `UNSUBSCRIBE_SECRET` unset is a 500, never a forgeable token (tested).

## Design
### Core: `@laneta/core/email`
- `unsubscribeUser(uid, token, { db? })` (`unsubscribe-user.ts`) returns `invalid_token`, `not_found` or `unsubscribed`.
  1. `verifyUnsubscribeToken` (constant-time compare; throws `EmailConfigError` without `UNSUBSCRIBE_SECRET`).
  2. Finds the user with `status: ACTIVE`; a deleted or unknown user is `not_found`.
  3. Upserts `UserPreferences` with `UNSUBSCRIBE_PREFERENCES` (`alerts`, `sportsAlerts`, `weeklyDigest`, `promotions` = false). Repeating it is harmless. `oddsAlerts` (odds-movement alerts for watchlist bets, in-app and email) stays on, as in laneta-server: decided by the user (2026-12-08).
- Exported: `unsubscribeUser`, `UNSUBSCRIBE_PREFERENCES`, `UnsubscribeResult`. The token helpers stay internal.

### API: `POST /api/unsubscribe` (`apps/api/app/api/unsubscribe/route.ts`)
- Public, no wrapper. The general `/api/*` rate limit (100/min per IP, `proxy.ts`) applies.
- 400 `Request body must be JSON`; 400 `Missing uid or token` (missing, empty or not a string); 403 `Invalid token`; 404 `User not found`; 200 `{ success: true }`; 500 `Internal server error` (logged).
- Error bodies are `{ success: false, error }` like the rest of the new API (laneta-server sent `{ error }`).

### Changes from laneta-server
- A soft-deleted user is 404 (was a 500).
- A missing preferences row is created with these preferences off (was a 500).
- A body that isn't JSON is 400.

### Config
- `UNSUBSCRIBE_SECRET` (already required since #26). Must be laneta-server's value so links in emails it already sent keep working.

## Ops, in order
1. Set `UNSUBSCRIBE_SECRET` on the api service to laneta-server's value (also needed by #26's welcome email).
2. Point the client's `/unsubscribe` page at the new API once `apps/client` exists (or the old client, if it stays in use meanwhile).

## Calls made by Claude
- Upsert instead of `update`, and `status: ACTIVE` filter (2026-12-08).
- Branch named `unsubscribeRoute` by the user (camel case, unlike the other branches) (2026-12-08).

## Changelog

### 2026-12-08: merged in #55
- **Why:** PR [#55](https://github.com/NivSolomon-Socal/LaNeta/pull/55) was merged into `main` (merge commit `f739990`, 2026-12-08 12:50 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-08: checked live against Resend
- **Why:** check the link in a real sent email. **Asked by:** the user.
- **Checked:** the welcome email Resend delivered to a test inbox has one unsubscribe link, `https://laneta.ai/unsubscribe?uid=…&token=…`. Its `uid` and `token` posted to `/api/unsubscribe` through ngrok → 200, preferences `f|f|t|f|f`; the same token with one character changed → 403. Full run in [2026-12-07-ResendWebhook&unsubscribeRoute.md](2026-12-07-ResendWebhook&unsubscribeRoute.md).

### 2026-12-08: `oddsAlerts` stays on (decided)
- **Why:** open question from review prep: unsubscribe leaves `oddsAlerts` on, while a complaint or hard bounce turns it off. **Asked by:** the user ("keep oddsAlerts on, same as the old server").
- **Changed:** no code change. `oddsAlerts` gates the odds-movement alerts for watchlist bets (in-app and email, `oddsWatchlistScheduler.js` in laneta-server); unsubscribe keeps leaving it on. Moved from "Calls made by Claude" and Open issues to Design, as decided by the user.

### 2026-12-08: merged into the Resend webhook branch, PR #55
- **Why:** steps 2 and 3 of the email feature ship as one PR. **Asked by:** the user.
- **Changed:** this branch was merged into `resend-webhook` (`c649b98`), PR #54 closed and `unsubscribeRoute` deleted. The combined branch is `ResendWebhook&unsubscribeRoute`, PR #55; the merge and its checks are recorded in [2026-12-07-ResendWebhook&unsubscribeRoute.md](2026-12-07-ResendWebhook&unsubscribeRoute.md). No code change to this step.

### 2026-12-08: PR opened
- **Why:** `/pr-check` passed (independent, based on `main` at `4afebbe`, no code shared with other open PRs). **Asked by:** the user.
- **Changed:** branch pushed; PR #54 into `main`. `MIGRATION.md` Unsubscribe row `branch` → `pr`.
- **Commits:** `10e30e3` unsubscribeRoute: build log - PR #54 opened (docs and `MIGRATION.md` only)

### 2026-12-08: first version
- **Why:** email step 3. **Asked by:** the user.
- **Changed:** new `POST /api/unsubscribe` and `unsubscribeUser` in `@laneta/core/email`. The branch started on `email` (stacked, approved by the user) and was moved to `main` after #26 merged, before any commit.
- **Commits:** `7778cd1` unsubscribeRoute: POST /api/unsubscribe with laneta-server's signed links
  `3e5cdb7` unsubscribeRoute: architecture and MIGRATION.md - POST /api/unsubscribe
- **Files:** `packages/core/src/email/unsubscribe-user.ts` (logic), `packages/core/src/email/index.ts` (export), `apps/api/app/api/unsubscribe/route.ts` (route), and their tests; `docs/architecture/current-architecture.md` (route, export, env var, gaps); `MIGRATION.md` (Unsubscribe row, email step note).
- **Tests:** core 169 → 179 (`unsubscribe-user.test.ts`: token compatibility, wrong / short / other-secret tokens, repeat, missing preferences row, deleted user, unset secret); api 140 → 152 (`route.test.ts`: every status, tokens computed independently).
- **Checked:** `pnpm turbo run lint test --force`: 9/9 tasks, 371 tests. Live: API on port 4100 against `laneta_test`, curl with `openssl`-made tokens: 200 (preferences `t|t|t|t|t` → `f|f|t|f|f`), repeat 200, 403 other user's token, 200 with no preferences row (row created), 404 unknown and deleted user, 400 missing / non-string / non-JSON / empty body, 403 upper-cased token, 404 non-UUID uid, 405 GET, 403 for a 1 MB token, `x-ratelimit-limit: 100` present.

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/email/unsubscribe-user.ts` | `unsubscribeUser`, `UNSUBSCRIBE_PREFERENCES` |
| `packages/core/src/email/unsubscribe.ts` | Token (unchanged, from #26) |
| `apps/api/app/api/unsubscribe/route.ts` | `POST /api/unsubscribe` |

Commits, oldest first:
- `7778cd1` 2026-12-08 unsubscribeRoute: POST /api/unsubscribe with laneta-server's signed links
- `3e5cdb7` 2026-12-08 unsubscribeRoute: architecture and MIGRATION.md - POST /api/unsubscribe
- `10e30e3` 2026-12-08 unsubscribeRoute: build log - PR #54 opened

## Verification
All workspaces pass (db 2, redis 38, core 179, api 152); live checks as in the Changelog entry.

## Open issues & follow-ups
- The client `/unsubscribe` page (with `apps/client`).
- `UNSUBSCRIBE_SECRET` is not in the local `apps/api/.env.local`.
