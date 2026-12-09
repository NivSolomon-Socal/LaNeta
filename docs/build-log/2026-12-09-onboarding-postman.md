# Onboarding Postman collection: in the repo, matching `main`

| | |
|---|---|
| **Status** | 🔵 branch only |
| **Branch** | `onboarding-postman` |
| **PR** | none |
| **Dates** | started 2026-12-09 |
| **Last updated** | 2026-12-09 |
| **Last logged commit** | `a5e0b48` onboarding-postman: onboarding Postman collection in the repo, matching main |
| **Tests** | Newman, onboarding collection: 78 requests / 177 assertions, all passing, two live runs (2026-12-09). No app or package code changed |
| **Depends on** | [Onboarding](2026-12-01-onboarding.md), [User soft delete](2026-12-06-user-soft-delete.md) |

## Why
"LaNeta – Onboarding API edge cases" lived only in Postman. Run on `main` (`36ec700`) it failed 156 of 169 assertions, and none of them were onboarding bugs:
- Its reset sent a signed `user.deleted` and expected `GET /me` to recreate the user. Since the soft delete (`e24ab2c`), the row stays `DELETED` and that token gets 401 "Unauthorized - account deleted", so every later request ran as a deleted user.
- With the reset worked around, the remaining failures were expectations `main` changed on purpose. `amountToBet` missing or null now saves 100 (`eaa8489`), and time zones that can't be used are ignored instead of rejected. One wrongly "rejected" request then completed onboarding, so every later 400 test got "Onboarding already completed".

## Goals
1. A collection that passes against `main`, can be run again and again, and leaves no test users in Clerk.
2. In the repo, generated from a script (as `/api-checks` asks), on the shared environment template.

## Non-goals
- No API changes: every difference was intended behaviour.
- The other Postman-only collections (User profile, Sports, Watchlist, Rate limits) aren't touched. User profile resets the same way and needs the same fix.

## Approaches
**A. New Clerk user per reset (picked).** Delete the previous user in Clerk and LaNeta, create a new one (unique email), mint a token, and let `/me` create the row. Postman only, so it runs anywhere. About 25 resets per run, each one Clerk create, session and token call, and each one leaves a `DELETED` row in the database.
**B. Hard-delete the row between runs.** A database step outside Postman (a helper or a wrapper script around Newman).
Who picked it: the user (A).

## Design
- `lib.freshUser()` (collection variable `lib`, loaded with `eval`):
  1. Deletes the current Clerk user and sends a signed `user.deleted` to the API.
  2. Creates `laneta-postman-onboarding-<ms>+clerk_test@example.com`, a session and a 10-minute token.
  3. Calls `GET /me` and checks the user is not onboarded and has no phone number.
  4. Sets `resetStatus` to `ok` or the step that failed; every request after a reset asserts it.
- Folder 3 (accepted input) runs `freshUser` before each request. Setup and folder 4 call it once.
- Access: no token and a forged token get 401. After a signed `user.deleted`, both `POST /onboarding` and `GET /me` answer 401 "Unauthorized - account deleted".
- Accepted input now covers `amountToBet` missing or null (saved as 100) and a made-up, empty or numeric `timeZone` (ignored, default `America/Mexico_City` kept).
- Teardown deletes the last test user.

## Calls made by Claude
- The 404 "User not found" check (signed in, no row yet) was dropped from the live collection. The Clerk dev instance sends its real webhooks to the API being tested, so a real `user.created` can create the row first. The route unit test (`apps/api/app/api/user/onboarding/route.test.ts`) covers it.
- "Several errors" asserts the order `main` returns now (phone error last). The order isn't part of a contract, but the test asserts the exact body, as the rest of the collection does.

## Changelog
### 2026-12-09: first version
- **What:** `e2e/postman/generate-onboarding.mjs` and its output `onboarding.postman_collection.json`.
- **Why:** the Postman-only copy failed on `main` (see Why).
- **Who asked:** the user (run the onboarding collection on `main`; fix it with approach A).
- **Commits:** `a5e0b48`.
- **How it was checked:** two Newman runs through ngrok against the API on `main`: 78 requests / 177 assertions each, all passing. No `laneta-postman-onboarding` users left in Clerk afterwards; 28 `DELETED` rows per run in `laneta_dev`.

## Implementation
- `a5e0b48` onboarding-postman: onboarding Postman collection in the repo, matching main

| File | What |
|---|---|
| `e2e/postman/generate-onboarding.mjs` | Generator: helpers, folders 0–6 |
| `e2e/postman/onboarding.postman_collection.json` | Generated collection (don't edit by hand) |

## Verification
```
node e2e/postman/generate-onboarding.mjs
npx newman@6 run e2e/postman/onboarding.postman_collection.json \
  -e e2e/postman/laneta.postman_environment.example.json \
  --env-var baseUrl=<API or ngrok URL> --env-var clerkSecretKey=... --env-var clerkWebhookSecret=...
```

## Open issues & follow-ups
- Each run leaves 28 `DELETED` user rows in the dev database (harmless; clean up from time to time).
- User profile (and possibly the other Postman-only collections) needs the same reset fix.
