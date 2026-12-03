# User profile: `PATCH /me`, tracking, alerts toggle, subscription

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `user-profile` |
| **PR** | [#7](https://github.com/NivSolomon-Socal/LaNeta/pull/7) → `onboarding` (retarget to `main` once #20 merges) |
| **Dates** | started 2026-12-01 |
| **Depends on** | auth (#3, merged 2026-12-03), onboarding (#20, open) |

## Goal
Port the rest of `laneta-server/routes/user.js`, and make user sync survive a broken Clerk webhook.

## Specs
- Endpoints (status codes and `error` strings match the old server):

  | Method | Path | Notes |
  |---|---|---|
  | PATCH | `/api/user/me` | Updates profile and preferences; syncs the name to Clerk |
  | PATCH | `/api/user/tracking` | Saves tracking fields |
  | POST | `/api/user/alerts/toggle` | Turns alerts on or off |
  | GET | `/api/user/subscription` | Returns subscription status |

- **Missed Clerk webhooks:** first built here, now owned by auth (#3). See the 2026-12-03 update below.
- **Preferences row created on demand:** `PATCH /me` and the alerts toggle create a missing `UserPreferences` row (laneta-server answered 500). The row starts with `promotions` off, since a user with no row has no recorded consent to promotional email and `GET /me` already shows `false`; the column's default is `true`.
- **Time zone:** `PATCH /me` rejects an unknown zone with 400 (laneta-server also answered 400 here); onboarding drops it instead (`lenientTimeZoneField`).
- Client contract: call `/me` first after sign-in. Other routes return 401/404 until the user row exists.
- Out of scope: a reconciliation cron comparing Clerk users with the DB (goes with `apps/worker`).

## Implementation
- `packages/core/src/profile/` (validation + service), exported as `@laneta/core/profile`.
- `packages/core/src/users/fields.ts`: field rules shared by onboarding and profile (phone, amount, minutes, time zone, email preferences, brands). `phone.ts` and `brands.ts` moved here from `onboarding/`.
- `apps/api/lib/http.ts`: `validationError()` and `readJson()` helpers.
- Commits:
  - `4c3c602` Port the user profile endpoints from laneta-server
  - `db28b6d` user-profile: move phone/brands helpers into users; keep field internals private
  - `e9f9f42` user-profile: handle missed Clerk webhooks (superseded by auth; see below)
  - Merges of `main` and `onboarding` on 2026-12-03, then the promotions-consent fix and the click-fallback deferral (see below)

## Verification
- `pnpm lint`, `pnpm test`, `pnpm build` green. 196 tests: db 2, core 113, api 81.
- New tests: repeated `user.created` for a known Clerk id; webhook `user.created` linking a leftover row with the same email.
- Leftover scan clean.

## Open issues & follow-ups
- Contains `onboarding` (#20). Once #20 merges: update from `main`, retarget #7 to `main`.
- Organic click fallback (`ensureUserTracking`) deferred: noted in `apps/api/app/api/user/tracking/route.ts` and tracked in `MIGRATION.md`.
- Onboarding's own preferences upsert has the same `promotions` default; fix it on `onboarding`.
- Smaller items from the 2026-12-03 review, not changed: `COALESCE` in `saveTracking` keeps an empty-string `clickId`/`network`/`referredBy` (use `NULLIF` if old data has `''`); a name sent to Clerk stays changed if the DB write then fails; `phoneNumber` can't be cleared with `null`; validation is stricter than laneta-server for `timeZone`, `timeToSpendMinutes` (≤1440) and `emailPreferences` (prefixed messages, unknown keys rejected).
- The first commit isn't prefixed `user-profile:` (the convention came later).
- After #8 merges: add the per-user "sensitive" rate limit on `PATCH /api/user/me`.

## Updates

### 2026-12-03: updated from `main` and `onboarding`, review fixes
- **Merged** `main` (db-changes #18, then auth #3) and the latest `onboarding` (#20). Conflicts:
  - `packages/db/prisma/schema.prisma`: kept both `@@index([phoneNumber])` and `@@index([status])`.
  - Clerk webhook, `users/service.ts` and their tests: took auth's version. It replaces `e9f9f42`: links by email only to an `ACTIVE`, non-admin row whose Clerk account is gone, so the old `findUnique({ where: { email } })` is gone. The `[clerk-webhook-missed]` warning became auth's `[user/me] fallback` log.
  - `GET /api/user/me`: auth's fallback; `PATCH` unchanged.
  - `onboarding/validation.ts`: kept the shared field helpers and added `lenientTimeZoneField` for onboarding's new lenient time zone.
- **Fix:** a created preferences row no longer opts the user into promotional email (`NO_CONSENT_DEFAULTS` in `profile/service.ts`). Three new tests in `profile/service.test.ts`; the toggle test checks `promotions` too.
- **Review:** a legacy parity check of all four routes and an independent bug review. The click fallback was found unported and deferred (see Open issues).
- **Verification (2026-12-03):** `pnpm lint`, `pnpm test`, `pnpm build` green. 233 tests: db 2, core 128, api 103. Leftover scan clean.

