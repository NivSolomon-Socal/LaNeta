# Onboarding: `POST /api/user/onboarding` with a required phone number

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `onboarding` |
| **PR** | [#5](https://github.com/NivSolomon-Socal/LaNeta/pull/5) → `auth` (stacked) |
| **Dates** | started 2026-12-01 |
| **Depends on** | auth (#3) |

## Goal
Port onboarding from `laneta-server` and add a new requirement: every player gives a phone number.

## Specs
- `POST /api/user/onboarding` keeps the old statuses and response shape:
  - 404 when the user isn't in the DB
  - 400 when onboarding is already completed
  - 400 `{ error: "Validation failed", details: [...] }` on invalid input
  - `{ success, message, user }` on success
- `User.phoneNumber`: nullable column + index, stored as E.164. The migration `add_user_phone_number` is additive.
  - **Not unique** yet: without SMS verification, uniqueness would let someone block another person's number.
- Phone parsing: numbers without `+` are read as Mexican; the pre-2019 Mexican mobile `+52 1 …` is normalized.
- Deliberate fixes over the old server:
  - Completion is atomic: simultaneous submissions can't both succeed.
  - Invalid IANA time zones are rejected; time zones are stored in canonical spelling.
  - `timeToSpendMinutes` must be a whole number from 0 to 1440. Decimals or huge values now give 400 instead of 500.
  - Duplicate brands are stored once.
  - Non-object JSON bodies get a validation error.
- `GET /api/user/me` also returns `phoneNumber` (additive).
- Out of scope: the onboarding page with phone input (moves with `apps/client`), SMS verification + uniqueness, the PostHog `onboarding_completed` event.

## Implementation
- `@laneta/core/onboarding`: zod validation (keeps the old error messages), `libphonenumber-js`, and an atomic completion write.
- Route in `apps/api`; Prisma migration in `packages/db`.
- k6: `apps/api/load-tests/onboarding.k6.js`, shared `lib/` (paced Clerk calls, Svix-style webhook signing) and a README. It uses a pool of 96 Clerk test users.
- Commits:
  - `77eae01` onboarding: POST /api/user/onboarding with required phone number
  - `2e19129` onboarding: fix edge cases found while writing the Postman collection
  - also merges `auth` (`d9c7cae`), because the PR is stacked

## Verification
- `pnpm test` 120/120 (core 62, api 56, db 2). This includes 5 simultaneous submissions on the real test DB, where exactly 1 wins. Lint 4/4 · build ✅.
- Postman "LaNeta – Onboarding API edge cases": 79 requests / 171 assertions ✅. The auth collection still passes.
- k6 on a production build:

| Profile | Completed | Failed | Complete p95 |
|---|---|---|---|
| smoke | 10/10 | 0% | 39 ms |
| load | 50/50 | 0% | 281 ms |
| spike | 80/80 | 0% | 243 ms |

## Open issues & follow-ups
- **Open finding:** with 50+ simultaneous submissions each completion takes ~200–260 ms, vs ~30 ms at 10. The Postgres pool (10) is saturated, but that doesn't fully explain it. Investigate before production.
- The Clerk dev instance is full: the k6 pool uses 96 of its 100 users.
- Stacked on `auth`. Needs retargeting to `main` under the independent-PR rule.
- The old client doesn't send `phoneNumber`, so it can't complete onboarding against this API until `apps/client` ships.
