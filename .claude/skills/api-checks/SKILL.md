---
name: api-checks
description: Create API-level checks for a migrated functionality - a Postman collection (happy path + edge cases, runnable with Newman) - following the auth patterns. Use only when the user asks for Postman requests or an edge-case collection for a service.
argument-hint: <functionality>
disable-model-invocation: true
---

# API checks for: $ARGUMENTS

This creates files, so present a short plan first (requests, file paths) and wait for approval.

## Postman collection

- **Files:** `e2e/postman/<functionality>.postman_collection.json` (Postman v2.1). Make **one collection per functionality**; the user wants them split, not one big file. Share one environment template, `e2e/postman/laneta.postman_environment.example.json`, with `baseUrl`, `clerkToken`, `clerkWebhookSecret` and `clerkUserId`, all without real values.
- **Generator:** write the collection from a small script (`e2e/postman/generate-<functionality>.mjs`) instead of by hand, so edge cases stay easy to add. Commit both the script and its output.
- **Structure:** folders for *Setup* (reset the test user with signed Clerk `user.deleted` + `user.created` webhooks, so there are no Clerk API calls), *Happy path*, *Validation*, *Auth* (no token, bad scheme, expired or garbage token, deleted user, banned user) and *Teardown*.
- **Webhook signing:** sign Svix webhooks in a pre-request script with CryptoJS: `v1,` + base64 HMAC-SHA256 over `${id}.${timestamp}.${body}`, using the secret without the `whsec_` prefix and base64-decoded.
- **Assertions:** every request asserts the status code and the exact `{ success, error }` body or response shape from laneta-server. Chain IDs through collection variables.
- **Running it:** `npx newman@6 run e2e/postman/<f>.postman_collection.json -e <env> --env-var clerkToken=... --env-var clerkWebhookSecret=...`. Pass secrets only via `--env-var` and never write them to a file in the repo.
- Run it once against the local API (`pnpm --filter @laneta/api dev`, port 4000) and report pass/fail per folder. If it finds a real bug, report it and propose the fix (Plan first). Don't change the API on the spot.
