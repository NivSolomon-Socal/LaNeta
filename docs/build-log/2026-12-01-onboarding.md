# Onboarding: `POST /api/user/onboarding` with a required phone number

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `onboarding` |
| **PR** | [#20](https://github.com/NivSolomon-Socal/LaNeta/pull/20) → `main`. [#5](https://github.com/NivSolomon-Socal/LaNeta/pull/5) was merged by mistake on 2026-12-03 and undone by resetting `main`; GitHub can't reopen it |
| **Dates** | started 2026-12-01 · merged 2026-12-06 |
| **Last updated** | 2026-12-06 |
| **Last logged commit** | `eaa8489` onboarding: default amount to bet of 100 |
| **Tests** | db 2, core 122, api 84 (2026-12-06) |
| **Depends on** | auth (#3, merged 2026-12-03) |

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
- Phone numbers from **any country** are checked against libphonenumber's numbering plans (not just length) and stored as E.164.
  - A number with a country code (`+44 …`, `0044 …`, or the picked country's own prefix such as the US `011`) is read as that country.
  - A number without one is read as the optional `phoneCountry` (ISO 3166-1 alpha-2, any case, e.g. `US`, `ES`), the client's country picker. Missing or `null` → Mexico, so the default stays backward compatible. An unknown code → 400 `phoneCountry must be a valid country code (e.g. MX, US, ES)`.
  - Preferred client contract: a phone input with a country picker (e.g. `react-phone-number-input`, same metadata) that sends E.164; `phoneCountry` is the fallback for numbers typed without `+`.
  - The pre-2019 Mexican mobile `+52 1 …` is normalized.
  - No mobile-only check: libphonenumber can't reliably tell mobile from landline (US/CA and MX share formats). Mobile/ownership comes with SMS verification.
- Deliberate fixes over the old server:
  - Completion is atomic: simultaneous submissions can't both succeed. The transaction holds only the two writes (the claim and the preferences upsert); the user is read back after it commits, so the row lock is held as briefly as possible.
  - Time zones are stored in canonical spelling. An unusable one (unknown, empty, `null`, e.g. the browser's `Etc/Unknown`) is ignored and the stored time zone is kept, as in the old server, so it never blocks onboarding.
  - `timeToSpendMinutes` must be a whole number from 0 to 1440. Decimals or huge values now give 400 instead of 500.
  - Duplicate brands are stored once.
  - Non-object JSON bodies get a validation error.
  - A deleted user (status `DELETED`) never gets onboarding completed. `completeOnboarding` only updates ACTIVE users, so this holds even if the user is deleted after the route's auth check; that case now returns 404 "User not found" instead of 400 "Onboarding already completed".
  - A deleted user who signs up again doesn't keep their old onboarding. If `user.deleted` never removed the row (the webhook didn't arrive, or other rows still reference the user), a new Clerk account with the same email gets linked to the old row. That link now sets `onboardingCompleted: false`, clears `onboardingCompletedAt` and `phoneNumber`, and puts `timeZone` back to its default. Before, the user skipped onboarding. laneta-server's upsert had the same bug.
- `GET /api/user/me` also returns `phoneNumber` (additive).
- Out of scope: the onboarding page with phone input (moves with `apps/client`), SMS verification + uniqueness, the PostHog `onboarding_completed` event.

## Implementation
- `@laneta/core/onboarding`: zod validation (keeps the old error messages), `libphonenumber-js`, and an atomic completion write.
- Route in `apps/api`; Prisma migration in `packages/db`.
- k6: `apps/api/load-tests/onboarding.k6.js`, shared `lib/` (paced Clerk calls, Svix-style webhook signing) and a README. It uses a pool of 96 Clerk test users.
- Commits:
  - `77eae01` onboarding: POST /api/user/onboarding with required phone number
  - `2e19129` onboarding: fix edge cases found while writing the Postman collection
  - also merges `auth` (`d9c7cae`), because the PR was stacked; after `auth` merged, updated from `main`
  - `21fd00d`, `cb51ad6` onboarding: migration renamed to `20261203160000_add_user_phone_number` (after main's newest) and made idempotent (`IF NOT EXISTS`)
  - onboarding: unusable time zones are ignored instead of failing; records updated
  - onboarding: validate phone numbers from any country, with an optional `phoneCountry` for local formats
  - onboarding: reset onboarding when a deleted user's row is linked to a new Clerk account (`linkOrCreateUserFromClerk` in `@laneta/core/users`)
  - onboarding: only ACTIVE users can complete onboarding; `completeOnboarding` returns `not_found` for a missing or deleted user (route → 404)
  - onboarding: shorter completion transaction (read the user back after commit)

## Verification
- `pnpm test --force` 192/192 on 2026-12-06 after shortening the completion transaction (core 108, api 82, db 2); `tsc` ✅ for core and api.
- `pnpm --filter @laneta/core test` 109/109 and `pnpm --filter @laneta/api test` 82/82 on 2026-12-06 after limiting onboarding to ACTIVE users; `tsc` ✅ for core and api · lint ✅.
- `pnpm --filter @laneta/core test` 108/108 on 2026-12-06 after the onboarding reset on re-signup; `tsc` ✅ for core and api.
- `pnpm test` 191/191 on 2026-12-06 after adding international phone validation (core 107, api 82, db 2); lint ✅ · build ✅.
- Earlier: `pnpm test` 157/157 on 2026-12-03, after updating from `main` (core 75, api 80, db 2); first run 120/120. This includes 5 simultaneous submissions on the real test DB, where exactly 1 wins. Lint 4/4 · build ✅.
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
- The default phone country is the constant `MX`. When a second market exists, take it from the user's market (`packages/markets`).
- `libphonenumber-js` is pinned (`1.13.17`); numbering plans change, so bump it regularly (Renovate/Dependabot) or new number ranges will be rejected.
- The old client doesn't send `phoneNumber`. `apps/client` is being built against this API and must send it.
- The local `user-soft-delete` branch (not pushed) keeps deleted users as `DELETED` rows. If it comes back, its `deleteUserByClerkId` must also clear `onboardingCompleted`, `onboardingCompletedAt` and `phoneNumber`.

## Changelog
Every change to this step, newest first. Earlier changes are in Specs, Implementation and Verification above (written before the changelog format).

### 2026-12-06: merged in #20
- **Why:** PR [#20](https://github.com/NivSolomon-Socal/LaNeta/pull/20) was merged into `main` (merge commit `04fc56b`, 2026-12-06 15:21 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-06: default amount to bet of 100
- **Why:** players who skip the amount should start from a sensible budget, not 0. **Asked by:** the user.
- **Changed:** `amountToBet` in `POST /api/user/onboarding` was required ("amountToBet is required") → optional: missing or `null` stores 100. A value that is sent is validated as before (non-negative, 0 allowed). New users' default preferences and the `GET /api/user/me` fallback (no preferences row) were 0 → 100. The column default `UserPreferences.amountToBet` was 0 → 100; existing rows keep their value, since 0 may be a real answer. The value is a plain number; the client shows it in the market's currency (MXN today).
- **Commits:** `eaa8489` onboarding: default amount to bet of 100
- **Files:** `packages/core/src/users/defaults.ts` (new: `DEFAULT_AMOUNT_TO_BET`, exported from `@laneta/core/users`, the one place the value lives), `packages/core/src/onboarding/validation.ts` (optional with default), `packages/core/src/users/service.ts` and `format.ts` (use the constant), `packages/db/prisma/schema.prisma` + migration `20261206120000_amount_to_bet_default_100` (`SET DEFAULT 100` only), `MIGRATION.md`.
- **Tests:** db 2 → 2, core 114 → 122, api 83 → 84. New: missing/`null` amount → 100 and sent values (0, 99.99, 500) kept; onboarding without an amount stores 100; `/me` fallback; new users get 100; the database default equals `DEFAULT_AMOUNT_TO_BET` (catches schema/constant drift); the route returns and stores 100 when the amount is left out.
- **Checked:** lint ✅ · build ✅ · `pnpm test --force` 208/208. `prisma migrate diff` from the migrated test database to `schema.prisma` is empty.
- **Calls made by Claude:** one shared constant instead of repeating 100; the database default changed too, so rows created outside onboarding agree; existing rows not backfilled.

### 2026-12-06: `main` merged in twice
- **Why:** keep the PR mergeable. **Asked by:** the user.
- **Changed:** `c64dd6b` merged `main` with user soft delete (#21); the only conflict was the MIGRATION.md table (kept main's soft-delete row and this branch's onboarding and user-profile rows). `26d4aff` merged `main` with the build-log changelog (#22), no conflicts. No onboarding behaviour changed.
- **Commits:** `c64dd6b` merge, `26d4aff` merge
