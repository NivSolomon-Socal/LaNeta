---
name: api-checks
description: Create API-level checks for a migrated functionality - a Postman collection (happy path + edge cases, runnable with Newman) and/or a k6 load test - following the auth/onboarding patterns. Use only when the user asks for Postman requests, edge-case collections, or a load test for a service.
argument-hint: <functionality> [postman|k6|both]
disable-model-invocation: true
---

# API checks for: $ARGUMENTS

This creates files, so present a short plan first (requests or scenarios, file paths) and wait for approval.

## Postman collection

- **Files:** `e2e/postman/<functionality>.postman_collection.json` (Postman v2.1). Make **one collection per functionality**; the user wants them split, not one big file. Share one environment template, `e2e/postman/laneta.postman_environment.example.json`, with `baseUrl`, `clerkToken`, `clerkWebhookSecret` and `clerkUserId`, all without real values.
- **Generator:** write the collection from a small script (`e2e/postman/generate-<functionality>.mjs`) instead of by hand, so edge cases stay easy to add. Commit both the script and its output.
- **Structure:** folders for *Setup* (reset the test user with signed Clerk `user.deleted` + `user.created` webhooks, so there are no Clerk API calls), *Happy path*, *Validation*, *Auth* (no token, bad scheme, expired or garbage token, deleted user, banned user) and *Teardown*.
- **Webhook signing:** sign Svix webhooks in a pre-request script with CryptoJS: `v1,` + base64 HMAC-SHA256 over `${id}.${timestamp}.${body}`, using the secret without the `whsec_` prefix and base64-decoded.
- **Assertions:** every request asserts the status code and the exact `{ success, error }` body or response shape from laneta-server. Chain IDs through collection variables.
- **Running it:** `npx newman@6 run e2e/postman/<f>.postman_collection.json -e <env> --env-var clerkToken=... --env-var clerkWebhookSecret=...`. Pass secrets only via `--env-var` and never write them to a file in the repo.
- Run it once against the local API (`pnpm --filter @laneta/api dev`, port 4000) and report pass/fail per folder. If it finds a real bug, report it and propose the fix (Plan first). Don't change the API on the spot.

## k6 load test

- **Files:** `apps/api/load-tests/<functionality>.k6.js`. Reuse `lib/clerk.js` (paced, retries on 429) and `lib/webhook.js` (WebCrypto Svix signing; k6 has no `k6/crypto`). Add a `load:<functionality>` script to `apps/api/package.json` and a section to `apps/api/load-tests/README.md` in the same format as onboarding (scenarios table, profiles table, thresholds).
- **Profiles:** `smoke` / `load` / `spike` through `PROFILE`, with thresholds on p95 latency, unexpected status codes under 1% and checks above 99%, plus a correctness Counter where it makes sense (e.g. "exactly one completion per user").
- **Clerk limits:** the dev instance holds **100 users in total** and allows about 100 Backend API requests per 10 seconds. Reuse the existing `laneta-load-NNN+clerk_test@example.com` pool, check the user count before adding any, and never create users past the cap. Setup and teardown must leave no test rows in the DB.
- Run the `smoke` profile once against a production build (`pnpm build && pnpm --filter @laneta/api start`) and report the thresholds. Only run `load`/`spike` when the user asks.
