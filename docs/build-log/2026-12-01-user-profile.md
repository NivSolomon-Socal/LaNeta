# User profile: `PATCH /me`, tracking, alerts toggle, subscription

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `user-profile` |
| **PR** | [#7](https://github.com/NivSolomon-Socal/LaNeta/pull/7) → `main` (retargeted from `onboarding` on 2026-12-06, after #20 merged) |
| **Dates** | started 2026-12-01 · merged 2026-12-08 |
| **Last updated** | 2026-12-08 |
| **Last logged commit** | `de9251a` user-profile: architecture - PATCH /me calls Clerk before the transaction |
| **Tests** | db 2, redis 38, core 276, api 254 (2026-12-08) |
| **Depends on** | auth (#3, merged 2026-12-03), onboarding (#20, merged 2026-12-06), clerk-webhook-order (#24, merged 2026-12-08: `withClerkRetry`) |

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
- Smaller items from the 2026-12-03 review, not changed: `phoneNumber` can't be cleared with `null`; validation is stricter than laneta-server for `timeZone`, `timeToSpendMinutes` (≤1440) and `emailPreferences` (prefixed messages, unknown keys rejected).
- The first commit isn't prefixed `user-profile:` (the convention came later).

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

## Changelog

### 2026-12-08: merged in #7
- **Why:** PR [#7](https://github.com/NivSolomon-Socal/LaNeta/pull/7) was merged into `main` (merge commit `ddd457f`, 2026-12-08 14:08 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-08: `PATCH /me` calls Clerk before opening the transaction
- **Why:** the Clerk call ran inside the database transaction, so each name change held the user's row lock and a pooled connection for the whole Clerk round trip (up to 5s with retries). Calling Clerk first keeps the transaction to a few milliseconds, which is faster and lets the database take more writes. **Asked by:** the user ("open db transactions after u make the clerk call").
- **Changed:**
  - Route: when the request has a name, `withClerkRetry` sends it to Clerk (5s limit); `updateProfile` runs only after Clerk accepts. Clerk 400/422 → 400; other Clerk failures and timeouts → 502; the database is not touched in either case.
  - New outcome: Clerk accepts but the database write fails (rare) → 500. The name is changed in Clerk and the `user.updated` webhook syncs it; the other fields aren't saved. Retrying the same request is safe. Logged as "after Clerk accepted the name".
  - `updateProfile(userId, input, db)`: no options argument. Removed `beforeCommit`, `BeforeCommitContext`, `UpdateProfileOptions`, `TRANSACTION_TIMEOUT_MS` (back to Prisma's 5s default) and `COMMIT_MARGIN_MS`. The route no longer has the `not-sent` outcome or the time-left check.
- **Trade-off:** before, a Clerk failure left nothing changed anywhere, and a database failure after Clerk was already rare. Now that same rare case leaves the name changed while the other fields aren't saved, until the webhook syncs the name or the client retries.
- **Commits:** `7e5fc68` user-profile: PATCH /me calls Clerk before opening the transaction; `de9251a` user-profile: architecture - PATCH /me calls Clerk before the transaction
- **Files:** `packages/core/src/profile/service.ts`, `packages/core/src/profile/index.ts`, `apps/api/app/api/user/me/route.ts`, their tests, `docs/architecture/current-architecture.md`.
- **Tests:** core 281 → 276 (the five `beforeCommit` tests removed); api 252 → 254 (removed "too little time left → Clerk not called"; added: Clerk runs before the database write, a Clerk failure never calls `updateProfile`, Clerk ok + database failure → 500).
- **Checked:** `pnpm lint`, `pnpm test` green: db 2, redis 38, core 276, api 254.

Newest first. The sections above are from the earlier layout and are not rewritten: where they differ from an entry here, this entry describes the current behaviour.

### 2026-12-08: updated from `main` (ResendWebhook&unsubscribeRoute)
- **Why:** #55 merged into `main`, and PR #7 conflicted with it. **Asked by:** the user.
- **Changed:** merged `origin/main` (#55: Resend delivery webhook, `POST /api/unsubscribe`, `@laneta/core/email-events`). Conflicts, each resolved by keeping both sides:
  - `packages/core/package.json`: exports `./profile`, `./email` and `./email-events`.
  - `docs/architecture/current-architecture.md`: the summary row, diagram and `@laneta/core` table list this branch's routes and `profile` next to main's unsubscribe, Resend webhook and `email-events`; deferred items from both; #55 removed from the open PRs.
- **Commits:** merge `a21e8c1` Merge remote-tracking branch 'origin/main' into user-profile
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green: db 2, redis 38, core 281, api 252.

### 2026-12-08: second PR review: Clerk step within the transaction's time, honest outcomes
- **Why:** a second review of PR #7 found edge cases left by the first fix. **Asked by:** the user (fix 1, 2, 3 and 5 of that review).
- **Changed:**
  1. **Lock waits counted:** the 5s Clerk limit started when the Clerk call did, so a PATCH that first waited ~5s on the user's row lock could still run past the 10s transaction (500, name in Clerk, other fields lost). `updateProfile` now gives `beforeCommit` a `remainingMs` (the 10s timeout, less the time since the transaction started, less a 1s commit margin). The route limits Clerk to the smaller of 5s and `remainingMs`, and skips Clerk (502, nothing saved, logged `not-sent`) when under 1s is left.
  2. **Timeout = unknown outcome:** after a Clerk timeout the request may still be applied in Clerk, and the webhook then saves the name. The comment and log said "nothing saved". The route now tells the outcomes apart: `rejected`, `failed`, `not-sent` (nothing applied) and `unknown` (logged as "the name may still change in Clerk"). The 502 response text is unchanged, as the frontends show it; retrying the same PATCH is safe.
  3. **No retry with almost no time left:** `withClerkRetry` starts a retry only if at least `minTryMs` (default 1s) is left after its wait. Before, a retry could start 1ms before the deadline, be cut off at once and still reach Clerk.
  5. **Clerk refusing the name:** Clerk 400/422 now answers 400 with Clerk's message (e.g. `first_name is invalid`) instead of 502, so clients don't retry a value that can't pass. Other non-retryable Clerk errors (e.g. 404) stay 502.
- **Not changed:**
  - Item 4: a slow Clerk holds a database connection and the user's row for up to 5s per name change. This is the cost of an atomic update and is noted in the architecture doc.
  - Item 6: tracking sets `updatedAt` even when nothing changed.
- **Commits:** `21c2c0c` user-profile: PATCH /me gives Clerk only the time left in the transaction; a timeout is an unknown outcome; Clerk 400/422 → 400; `935b407` user-profile: architecture - Clerk step within the transaction's time left, outcomes of PATCH /me
- **Files:** `packages/core/src/profile/service.ts` (`BeforeCommitContext`, `TRANSACTION_TIMEOUT_MS`, `COMMIT_MARGIN_MS`), `packages/core/src/profile/index.ts`, `apps/api/lib/clerk.ts` (`minTryMs`, `MIN_CLERK_TRY_MS`), `apps/api/app/api/user/me/route.ts` (`ClerkOutcome`), their tests, `docs/architecture/current-architecture.md`.
- **Tests:** core 248 → 250 (`remainingMs` given; a 1.5s lock wait taken out of it); api 209 → 214 (`minTryMs` skips or allows a retry; Clerk 400 and 422 → 400 with Clerk's message and nothing saved; 404 → 502 after one try; too little time left → Clerk not called; a timeout logged as an unknown outcome). The `/me` tests can set the transaction's time left.
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green: db 2, redis 38, core 250, api 214.

### 2026-12-08: PR review fixes: Clerk time limit and retries, tracking, validation
- **Why:** a review of PR #7 found two bugs and two smaller issues. **Asked by:** the user ("fix 1-4… make sure rate limit & retries manage correct").
- **Changed:**
  1. **Clerk name update in `PATCH /me`:** it had no time limit inside the 10s transaction. A Clerk call slower than 10s expired the transaction, answered 500, could still change the name in Clerk, and lost the rest of the update. It now goes through `withClerkRetry` (from #24: 429, 5xx and network errors, 3 tries) with a 5s overall limit (`CLERK_NAME_UPDATE_DEADLINE_MS`). Past it: rollback, 502, and no new try. A request already sent can't be cancelled (the SDK takes no signal); if it lands later, the `user.updated` webhook mirrors the name. `withClerkRetry` takes an optional `deadlineMs` and throws `ClerkDeadlineError`. A retry whose wait would end past the deadline isn't started.
  2. **Tracking:** `saveTracking` treats `''` as empty (`COALESCE(NULLIF(col, ''), new, col)`), as laneta-server and `formatUserResponse` do. Before, a stored `''` was never filled, but the route answered success. An `''` with nothing new for it stays as it is.
  3. **Lone unknown time zone:** `{ timeZone: "Etc/Unknown" }` answers 200 with nothing saved (laneta-server: 200). Before: 400 `No valid fields to update`.
  4. **`phoneCountry` without `phoneNumber`** is ignored, so an invalid one no longer blocks the other fields.
  - Not changed: the tracking route still answers `Tracking already set` once `clickId` and `network` are both set, so `area` isn't saved then (laneta-server's behaviour, kept on purpose).
- **Rate limits and retries, after the merge:** `PATCH /me` keeps its 10-a-minute-per-user limit; the other routes have the general per-IP limit. Every Clerk call here retries (`GET /me` getUser, `PATCH /me` updateUser with the 5s limit). Signup emails retry in `@laneta/core/email`. Database writes aren't retried: each request is one transaction or one atomic statement, and a failure answers 500 for the client to retry.
- **Commits:** `1ddee4b` user-profile: tracking fills empty strings; PATCH /me ignores phoneCountry without a number and accepts a lone unknown time zone; `7331ded` user-profile: PATCH /me retries Clerk's name update within a 5s limit, inside the 10s transaction; `bd63f8a` user-profile: architecture - Clerk deadline on PATCH /me, review fixes
- **Files:** `apps/api/lib/clerk.ts` (`deadlineMs`, `ClerkDeadlineError`), `apps/api/app/api/user/me/route.ts`, `packages/core/src/profile/service.ts`, `packages/core/src/profile/validation.ts`, their tests, `apps/api/app/api/user/tracking/route.test.ts`, `docs/architecture/current-architecture.md`.
- **Tests:** core 240 → 248 (empty-string tracking, lone time zone, `phoneCountry` ignored or still checked); api 199 → 209 after the merge: `withClerkRetry` deadline (4), `PATCH /me` retries a 503, doesn't retry a 422, 502 and nothing saved when Clerk hangs with no second try, lone time zone 200, `phoneCountry` ignored, tracking fills `''`. The `/me` tests shorten the Clerk limit to 500ms.
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green: db 2, redis 38, core 248, api 209.

### 2026-12-08: updated from `main` (clerk-webhook-order)
- **Why:** #24 merged into `main` with `withClerkRetry`, which fix 1 uses; PR #7 conflicted with `main`. **Asked by:** the user (chose to merge).
- **Changed:** merged `origin/main` (clerk-webhook-order #24). Conflicts:
  - `apps/api/app/api/user/me/route.ts`: imports from both (`withClerkRetry` and this branch's `http`/`rate-limit` helpers).
  - `docs/architecture/current-architecture.md`: in-flight table without #24, #26 and #27 (merged or replaced by #55).
- **Commits:** merge `82ff9bc` Merge remote-tracking branch 'origin/main' into user-profile
- **Checked:** `pnpm lint`, `pnpm test` green: db 2, redis 38, core 248, api 199.

### 2026-12-08: `PATCH /me` rate limited to 10 a minute per user
- **Why:** laneta-server put `sensitiveRateLimit` (10 a minute) on `PATCH /me`; it waited for the rate limiter, which is on `main` since redis (#8). **Asked by:** the user ("is rate limit & retries managed well?"), who chose per user over per IP.
- **Changed:** `PATCH /api/user/me` calls `checkRateLimit(req, RATE_LIMITS.sensitive, "user:<id>")` after auth. Over the limit → 429 `Too many requests, please try again later` with `Retry-After` and `retryAfter`, nothing saved. Every answer carries `X-RateLimit-Limit` / `X-RateLimit-Remaining`. The update itself moved into `updateMe()` in the same file, unchanged.
  - Counted per user, not per IP as in laneta-server, so people sharing an IP (mobile carriers) don't block each other. The general 100-a-minute per-IP limit in `proxy.ts` still applies first.
  - Requests that fail auth (401) or have no user row yet (404) aren't counted.
  - The other three routes had only the general limit in laneta-server; `proxy.ts` covers them.
- **Retries, reviewed, nothing changed:** the Clerk name update fails cleanly (rollback, 502, the client can retry), and a commit failure after Clerk succeeded is repaired by the `user.updated` webhook. The tracking and alerts writes are single atomic statements. Signup emails from `GET /me` retry with backoff in `@laneta/core/email` (from `main`).
- **Commits:** `1b19018` user-profile: PATCH /me rate limited to 10 a minute per user; `218129c` user-profile: architecture - profile routes, PATCH /me rate limit, open PRs refreshed
- **Files:** `apps/api/app/api/user/me/route.ts`, `apps/api/app/api/user/me/route.test.ts`, `docs/architecture/current-architecture.md` (this branch's routes and `@laneta/core/profile` written as merged; open PRs refreshed), `MIGRATION.md`.
- **Tests:** api 163 → 167: the 11th request gets 429 with `Retry-After` and saves nothing; a second user from the same IP isn't blocked; failed-auth requests don't count; off with `RATE_LIMIT_ENABLED=false`. The `/me` tests use a fresh in-memory limiter each.
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green: db 2, redis 38, core 240, api 167.

### 2026-12-08: updated from `main` (email)
- **Why:** bring the branch up to date before review. **Asked by:** the user.
- **Changed:** merged `origin/main` (email #26, workflow-stacking #53). Conflicts, each resolved by keeping both sides:
  - `packages/core/package.json`: exports both `./profile` and `./email`.
  - `apps/api/app/api/user/me/route.ts`: imports both; the `GET` comment keeps main's signup-email text and this branch's "call this first" note.
  - `apps/api/app/api/user/me/route.test.ts`: `beforeEach` resets the Clerk `updateUser` mock and sets up the email outbox.
- **Commits:** merge `fbef023` Merge origin/main into user-profile (and the earlier `d210b99`, redis #8, on 2026-12-07)
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green: db 2, redis 38, core 240, api 163.

### 2026-12-06: `PATCH /me` explains that the phone number can't be removed
- **Why:** the review noted that `phoneNumber: null` is rejected. Onboarding requires a phone number, so the user decided to keep "replace, not remove" and make the rejection clear. **Asked by:** the user.
- **Changed:** `null`, `""` or only spaces → 400 `phoneNumber can't be removed, only changed to another valid number` (was `phoneNumber must be a string` for `null`, `phoneNumber must be a valid phone number` for `""`). `phoneCheck` now skips when `phoneNumber` or `phoneCountry` already has its own error, so each problem is reported once. Onboarding's messages are unchanged.
- **Not done:** verifying a changed number (an SMS code, e.g. through Clerk's phone numbers): a possible later feature.
- **Commits:** `253ae84` user-profile: clear error when PATCH /me tries to remove the phone number
- **Files:** `packages/core/src/profile/validation.ts` (`phoneNumberUpdateField`), `packages/core/src/users/fields.ts` (`phoneCheck`), the profile and onboarding validation tests.
- **Tests:** core 189 → 193: removal with `null`, `""` and spaces; a non-string number; onboarding's `""` keeps its message.
- **Checked:** `pnpm lint`, `tsc --noEmit`, tests green: db 2, core 193, api 107.

### 2026-12-06: `PATCH /me` pushes the name to Clerk inside the update transaction
- **Why:** the name went to Clerk before the database write and was never undone. If the write failed, Clerk kept the new name, the client got 500 and the preference changes from the same request were lost. **Asked by:** the user (from the branch review).
- **Changed:** `updateProfile(userId, input, { beforeCommit }, db)` runs `beforeCommit` inside its transaction after every write and before the commit; the route passes the Clerk name update.
  - Clerk fails → rollback, 502 `Failed to update profile with auth provider`, nothing saved (unchanged contract).
  - A write fails → Clerk is never called, 500. Before: Clerk had already changed.
  - Clerk succeeds but the commit fails (rare) → 500; the `user.updated` webhook still mirrors the name.
  - Transaction timeout 10s (Prisma default 5s) for the Clerk call; the user's row stays locked for that call.
- **Not changed here:** `user.updated` webhooks arriving out of order can write an older name over a newer one. That is auth's webhook code on `main` and doesn't depend on this branch; proposed as its own branch (`clerk-webhook-order`, read the current user from Clerk on each event), not started.
- **Commits:** `2cfd4c4` user-profile: PATCH /me pushes the name to Clerk inside the update transaction
- **Files:** `packages/core/src/profile/service.ts` (`beforeCommit`, `UpdateProfileOptions`), `apps/api/app/api/user/me/route.ts` (`ClerkUpdateError` → 502), `packages/core/src/profile/service.test.ts`.
- **Tests:** core 186 → 189: `beforeCommit` runs once after the writes (the change isn't visible outside the transaction yet), throwing rolls back user and preferences, a failed write never runs it. The API test "502 and nothing saved when Clerk rejects the name change" now checks the rollback.
- **Checked:** `pnpm lint`, `tsc --noEmit` in core and api, tests green: db 2, core 189, api 107.

### 2026-12-06: `PATCH /me` phone country, time zone and email preferences
- **Why:** a review of the branch after the merge below found that `PATCH /me` read every phone number as Mexican, and rejected `timeZone` and `emailPreferences` values that laneta-server accepted. **Asked by:** the user.
- **Changed:**
  - `phoneNumber` is checked against the new optional `phoneCountry` (missing → Mexico); a `+` country code in the number wins. Shared with onboarding as `phoneCheck` / `withNormalizedPhone` in `users/fields.ts`. Before: `phoneCountry` ignored, so `202 555 0123` from a US user was saved as `+522025550123`.
  - `timeZone`: 400 `timeZone must be a string up to 64 characters` for a non-string, empty or over-64 value (laneta-server's check and message). A known zone is stored canonically; an unknown one (`Etc/Unknown`) is dropped and the rest of the update saves. Before: 400 for any non-IANA value. laneta-server stored unknown strings as sent.
  - `emailPreferences`: null, non-objects and unknown keys ignored; a non-boolean value is `<key> must be a boolean` (laneta-server's message). Before: 400 with `emailPreferences.`-prefixed messages. Onboarding keeps the strict field.
  - Removed the now-unused `phoneNumberField` and strict `timeZoneField`.
  - `MIGRATION.md`: the row no longer describes a PR stacked on `onboarding`.
- **Commits:** `4f59c6e` user-profile: PATCH /me takes phoneCountry; timeZone and emailPreferences as in laneta-server
- **Files:** `packages/core/src/users/fields.ts` (phone check, `profileTimeZoneField`, `lenientEmailPreferencesField`), `packages/core/src/profile/validation.ts`, `packages/core/src/onboarding/validation.ts` (uses the shared phone check), `packages/core/src/profile/validation.test.ts`, `MIGRATION.md`.
- **Tests:** core 175 → 186: phone with `phoneCountry`, country code winning, invalid country, the time zone 400 cases and unknown zone dropped, ignored `emailPreferences` values and keys.
- **Checked:** `pnpm lint`, `tsc --noEmit` in core and api, `pnpm test` green: db 2, core 186, api 107.
- **Still open from the review:** `timeToSpendMinutes` ≤ 1440 is stricter than laneta-server. (The Clerk-before-database order and the phone-removal message were handled in later entries.)

### 2026-12-06: updated from `main` (onboarding merged)
- **Why:** onboarding (#20) merged into `main`; this branch was stacked on it. **Asked by:** the user.
- **Changed:** merged `origin/main` (onboarding, user soft delete, build-log changes). Conflicts:
  - `onboarding/validation.ts`: kept the shared `users/fields.ts` helpers and added main's `phoneCountry`, optional `amountToBet` (default 100) and the phone check against the picked country.
  - `onboarding/validation.test.ts`: phone helpers imported from `users/phone`.
  - `MIGRATION.md` and the build-log index: main's rows and timeline, this branch's notes.
  - `apps/api/app/api/user/me/route.test.ts`: the "nothing saved when Clerk rejects" test checks that `999` wasn't stored instead of the old database default `0` (main changed it to 100).
- **Commits:** merge `2dcbc94` Merge origin/main into user-profile
- **Checked:** types, lint and tests green: core 175, api 107.

