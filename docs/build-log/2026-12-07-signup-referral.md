# Signup referral: the Clerk `user.created` webhook applies the referral code

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `signup-referral` (from `dev`) |
| **PR** | [#46](https://github.com/NivSolomon-Socal/LaNeta/pull/46) → `dev` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `a3ddd70` signup-referral: architecture and MIGRATION.md - webhook applies the signup referral |
| **Tests** | db 2, core 350, api 320, redis 38, sports 85, worker 11 skipped (2026-12-07) |
| **Depends on** | `rewards-points-core` (`applyReferral`, `User.referralAppliedAt`) and `email`/auth webhook, all on `dev` |

## Why
laneta-server applied the referral code a player signed up with: the Clerk `user.created` webhook read `unsafe_metadata.referralCode`, stored it as `referredBy` and called `referralService.processReferralSignup`. The new webhook stored `referredBy` but never applied the code, so the referrer got no signup count and no points unless the player app also called `POST /api/rewards/apply-referral`.

## What we verified (2026-12-07)
- Old code: `laneta-server/routes/clerkWebhook.js` (user.created: `referredBy` on create, then fire-and-forget `processReferralSignup(code, user.id)`, errors only logged) and `services/rewards/referralService.js` (unknown code and self-referral skipped; `signupCount` +1 on every call; points with dedup key `referral:<newUserId>`).
- New code: `applyReferral` in `@laneta/core/rewards` already does this once per user (`User.referralAppliedAt`, conditional update under a row lock) and awards through `awardPointsInTx`, the points writer. The seeded referral task is inactive, so it records the referral without points until it is turned on.

## Goals
1. A `user.created` that creates the user row applies the sign-up code through `applyReferral` (no second implementation).
2. An unknown/own code or a rewards error never changes the webhook's answer (200 as before); the error is reported.
3. A retried delivery, or a `user.created` that links an existing row, does not apply it again.
4. The `GET /api/user/me` fallback create does the same, so the result doesn't depend on which one creates the user.

## Non-goals
- PostHog events and the admin `user:created` socket event (deferred with analytics and the worker).
- Turning on the referral task's points (a seed/admin decision).

## Anti-goals
- A webhook 500 (and Svix retry storm) because of a referral problem.
- A referral counted or awarded twice for one user.

## Design
### `apps/api/lib/referral.ts`
`applySignupReferral(userId, code, where)`: no code → nothing. Otherwise awaits `applyReferral(userId, code)`; `invalid` → `console.warn`, `already_processed` / `processed` → `console.info`; any thrown error → `reportError` (`@/lib/errors`, Sentry with the user id, context `step: "signup-referral"`). Never throws.

### Webhook and `/me`
- `POST /api/webhooks/clerk` `user.created`: only when `linkOrCreateUserFromClerk` returns `created`, after `sendSignupEmails`, calls `applySignupReferral(user.id, input.referralCode, "clerk-webhook")`.
- `GET /api/user/me` fallback: the Clerk backend user it already fetches carries `unsafeMetadata`, and `clerkUserInputFromUser` already reads `referralCode`; when it creates the row it calls the same helper with `"user/me"`. Whichever path creates the row applies the code; the other sees `created: false` and does nothing.
- `POST /api/rewards/apply-referral` is unchanged; after a sign-up with a code it answers `alreadyProcessed`.

### Deliberate changes from laneta-server
- Awaited instead of fire-and-forget: one short transaction, and a promise left running after a Next.js response can be cut off on serverless; it also makes the outcome testable.
- Applied only by the call that created the row, and once per user (`referralAppliedAt`), so `signupCount` no longer grows on retries.

## Calls made by Claude
- Await the referral before answering (see above) (2026-12-07).
- The helper lives in `apps/api/lib` (not core) so it reports through the app's Sentry-aware `reportError` and tests can mock `@laneta/core/rewards` (2026-12-07).
- Tests that need points use `apps/api/test/referral.ts`, which makes the referral task read as active inside `applyReferral`'s transaction only; the seeded task is never changed because other workspaces' tests share the database (2026-12-07).
- "Self code" can't happen on a brand-new row (it has no code yet); the case that could, a linked existing row, is tested as "not applied" (2026-12-07).

## Changelog

### 2026-12-07: PR opened
- **Why:** approved plan. **Asked by:** the user.
- **Changed:** PR #46 opened into `dev`.

### 2026-12-07: first version
- **Why:** parity with laneta-server's webhook. **Asked by:** the user (approved plan).
- **Changed:** `user.created` (row created) and the `/me` fallback create now apply `unsafe_metadata.referralCode` via `applyReferral`; before, only `referredBy` was stored.
- **Commits:** `7ca92ec` signup-referral: the Clerk user.created webhook applies the referral code; `a3ddd70` signup-referral: architecture and MIGRATION.md - webhook applies the signup referral
- **Files:** `apps/api/lib/referral.ts` (new helper), `apps/api/app/api/webhooks/clerk/route.ts`, `apps/api/app/api/user/me/route.ts`, `apps/api/app/api/rewards/apply-referral/route.ts` (comment), `apps/api/test/referral.ts` (test controls), the two route tests, docs.
- **Tests:** api 313 → 320: webhook valid code awarded once across a retry, recorded without points while the task is inactive, unknown code 200 and nothing recorded, linked row not applied, rewards error 200 and reported; `/me` applies once across two calls, rewards error still 200 and reported.
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green on a separate test database.

## Implementation
| Path | Role |
|---|---|
| `apps/api/lib/referral.ts` | `applySignupReferral`: awaited, never throws |
| `apps/api/app/api/webhooks/clerk/route.ts` | Calls it after the signup emails when the row was created |
| `apps/api/app/api/user/me/route.ts` | Same in the fallback create |
| `apps/api/test/referral.ts` | `withReferralControls` for `vi.mock("@laneta/core/rewards")`: `taskActive`, `failNext` |

Commits, oldest first:
- `7ca92ec` 2026-12-07 signup-referral: the Clerk user.created webhook applies the referral code
- `a3ddd70` 2026-12-07 signup-referral: architecture and MIGRATION.md - webhook applies the signup referral

## Verification
`pnpm lint` and `pnpm build` pass; `pnpm test`: db 2, core 350, api 320, redis 38, sports 85 passed, worker 11 skipped (needs Redis, unchanged).

## Open issues & follow-ups
- `referredBy` is still stored from the metadata on create even when the code is unknown (as laneta-server did); only `referralAppliedAt`, `signupCount` and points depend on a valid code.
