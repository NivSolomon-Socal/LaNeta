# User profile: `PATCH /me`, tracking, alerts toggle, subscription

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `user-profile` |
| **PR** | [#7](https://github.com/NivSolomon-Socal/LaNeta/pull/7) → `onboarding` (stacked) |
| **Dates** | started 2026-12-01 |
| **Depends on** | onboarding (#5) |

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

- **Missed Clerk webhooks:** `linkOrCreateUserFromClerk` resolves in a fixed order, and running it twice is safe:
  1. same Clerk id → return the row unchanged
  2. same email → link that row to the new Clerk id
  3. otherwise → create the user
- The webhook's `user.created` uses this order too. Before, a missed `user.deleted` followed by re-signup failed on the unique email, and Clerk retried forever.
- The `/me` fallback logs `console.warn` tagged `[clerk-webhook-missed]`, as a Railway log-alert hook. This moves to Sentry later.
- Client contract: call `/me` first after sign-in. Other routes return 401/404 until the user row exists.
- Out of scope: a reconciliation cron comparing Clerk users with the DB (goes with `apps/worker`).

## Implementation
- `packages/core/src/profile/` (validation + service), exported as `@laneta/core/profile`.
- `packages/core/src/users/fields.ts`: field rules shared by onboarding and profile (phone, amount, minutes, time zone, email preferences, brands). `phone.ts` and `brands.ts` moved here from `onboarding/`.
- `apps/api/lib/http.ts`: `validationError()` and `readJson()` helpers.
- Commits:
  - `4c3c602` Port the user profile endpoints from laneta-server
  - `db28b6d` user-profile: move phone/brands helpers into users; keep field internals private
  - `e9f9f42` user-profile: handle missed Clerk webhooks

## Verification
- `pnpm lint`, `pnpm test`, `pnpm build` green. 196 tests: db 2, core 113, api 81.
- New tests: repeated `user.created` for a known Clerk id; webhook `user.created` linking a leftover row with the same email.
- Leftover scan clean.

## Open issues & follow-ups
- Stacked on `onboarding`. Needs retargeting to `main` under the independent-PR rule.
- The first commit isn't prefixed `user-profile:` (the convention came later).
- After #8 merges: add the per-user "sensitive" rate limit on `PATCH /api/user/me`.
