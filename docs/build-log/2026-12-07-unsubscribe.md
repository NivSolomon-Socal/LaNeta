# Unsubscribe: one-click unsubscribe from our emails' signed links

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `unsubscribe` |
| **PR** | [#51](https://github.com/NivSolomon-Socal/LaNeta/pull/51) → `dev` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `b4adbe9` unsubscribe: architecture and MIGRATION.md |
| **Tests** | db 2, core 358, api 366, redis 38, sports 128 (2026-12-07) |
| **Depends on** | email (`@laneta/core/email` unsubscribe tokens), route errors (`withErrors`), redis (proxy rate limit); all on `dev` |

## Why
Every email we send (and every email laneta-server sent) has an unsubscribe link to the client's `/unsubscribe?uid=…&token=…` page, which posts to `/api/unsubscribe`. The monorepo made the links but had no route to receive them. This is email step 3.

## What we verified (2026-12-07)
- `laneta-server/routes/unsubscribe.js`: `POST /`, public, body `{ uid, token }`; 400 `Missing uid or token`, 403 `Invalid token`, 404 `User not found`, 200 `{ success: true }`, 500 on any error. It turns off `alerts`, `sportsAlerts`, `weeklyDigest`, `promotions` with `userPreferences.update`, so a user without a preferences row got a 500.
- `services/email/emailTemplates.js`: the token is `createHmac('sha256', SECRET).update(String(userId)).digest('hex')`, compared with `timingSafeEqual`. Its secret falls back to `JWT_SECRET` and then a hard-coded string.
- `@laneta/core/email/unsubscribe.ts` already makes the same token from `UNSUBSCRIBE_SECRET` (no fallback). A test vector computed with the old code's expression verifies with the new code.

## Goals
1. Links in emails laneta-server sent keep working (same algorithm, same secret).
2. Same statuses and error strings as laneta-server, as `{ success: false, error }`.
3. No token is accepted when `UNSUBSCRIBE_SECRET` is missing.
4. Only the four email preferences change.

## Non-goals
- The client's `/unsubscribe` page (in `apps/client`, not migrated yet).
- PostHog events (deferred).

## Anti-goals
- Unsubscribing a user without a token made with our secret for that user id.
- Changing any other preference field.

## Design
### API
`POST /api/unsubscribe` (`apps/api/app/api/unsubscribe/route.ts`), public, wrapped in `withErrors(…, "unsubscribe")`. The proxy's general per-IP limit (100 per minute) applies; `proxy.test.ts` now checks the path isn't exempt.

| Case | Status | Body |
|---|---|---|
| Unsubscribed | 200 | `{ success: true }` |
| Body not JSON | 400 | `Request body must be JSON` |
| `uid` or `token` missing, empty or not a string | 400 | `Missing uid or token` |
| Token doesn't match | 403 | `Invalid token` |
| Unknown or `DELETED` user | 404 | `User not found` |
| `UNSUBSCRIBE_SECRET` missing, or any thrown error | 500 | `Internal server error` (reported) |

### Core (`@laneta/core/email`)
- `verifyUnsubscribeToken(userId, token)`: constant-time compare; throws `EmailConfigError` without the secret.
- `unsubscribeWithToken(userId, token, db?)`: verify → find the `ACTIVE` user → upsert `UserPreferences` with `UNSUBSCRIBED_PREFERENCES` (four `false`). Returns `unsubscribed` / `invalid_token` / `not_found`; a foreign-key error from a user deleted mid-request is `not_found`. Logs the user id (never the email).

### Deliberate changes from laneta-server
1. A missing `UserPreferences` row is created with the four off (was 500).
2. A soft-deleted (`DELETED`) user gets 404 (the old server had no soft delete).
3. No fallback secret: without `UNSUBSCRIBE_SECRET` the route answers 500 and reports.
4. A body that isn't JSON gets 400 `Request body must be JSON`; non-string `uid`/`token` get `Missing uid or token`.
5. The log line has the user id only, not the email.

## Ops, in order
1. Set `UNSUBSCRIBE_SECRET` on the API service to laneta-server's value (if it ran on the `JWT_SECRET` or hard-coded fallback, use that value), so old links verify.

## Calls made by Claude
- The core function lives in `@laneta/core/email` next to the token code, exported as `unsubscribeWithToken`. (2026-12-07)
- 400 `Request body must be JSON` for a non-JSON body, as in watchlist and onboarding. (2026-12-07)

## Changelog

### 2026-12-07: first version
- **Why:** port laneta-server's unsubscribe route (email step 3). **Asked by:** the user (the approved plan).
- **Changed:** added `POST /api/unsubscribe` and `unsubscribeWithToken`; exported `verifyUnsubscribeToken` and `UNSUBSCRIBED_PREFERENCES`. Architecture doc and `MIGRATION.md` (Unsubscribe → pr) updated.
- **Commits:** `22861fd` unsubscribe: POST /api/unsubscribe with laneta-server's signed links; `b4adbe9` unsubscribe: architecture and MIGRATION.md
- **Files:** `packages/core/src/email/unsubscribe.ts`, `packages/core/src/email/index.ts`, `apps/api/app/api/unsubscribe/route.ts`, tests next to both, `apps/api/proxy.test.ts`.
- **Tests:** core 350 → 358 (+8: old-algorithm vector, bad/foreign/other-secret tokens, missing secret throws, four off and others untouched, missing row created, unknown and deleted user). api 352 → 366 (+14: 200, missing row, 7 kinds of missing field, non-JSON, 403 cases, 404 unknown and deleted, 500 + report without the secret, the proxy limits the path).
- **Checked:** `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm test`, `pnpm build` (`/api/unsubscribe` in the output) all green on a separate test database.

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/email/unsubscribe.ts` | Token make/verify, `unsubscribeWithToken` |
| `packages/core/src/email/index.ts` | Exports the unsubscribe API |
| `apps/api/app/api/unsubscribe/route.ts` | The public route |

No new dependencies, no schema change.

Commits:
- `22861fd` 2026-12-07 unsubscribe: POST /api/unsubscribe with laneta-server's signed links
- `b4adbe9` 2026-12-07 unsubscribe: architecture and MIGRATION.md

## Verification
2026-12-07: lint (8 tasks), tests (db 2, core 358, api 366, redis 38, sports 128; worker's 11 skipped as before) and build passed.

## Open issues & follow-ups
- The client `/unsubscribe` page moves with `apps/client`.
- `UNSUBSCRIBE_SECRET` must match laneta-server's value in production (see Ops).
