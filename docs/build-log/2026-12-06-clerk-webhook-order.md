# Clerk webhook order: `user.created` and `user.updated` use Clerk's current user

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `clerk-webhook-order` |
| **PR** | [#24](https://github.com/NivSolomon-Socal/LaNeta/pull/24) → `main` |
| **Dates** | started 2026-12-06 · merged 2026-12-08 |
| **Last updated** | 2026-12-08 |
| **Last logged commit** | `6c9ad48` Merge origin/main into clerk-webhook-order |
| **Tests** | db 2, core 169, redis 38, api 172 (2026-12-08) |
| **Depends on** | auth (Clerk webhook, `updateUserFromClerk`), user soft delete (`updateUserFromClerk` only updates `ACTIVE` rows), email (signup emails from the call that creates the row); all on `main` |

## Why
Clerk sends webhooks through Svix, which doesn't deliver them in order and retries a failed delivery for about a day. `user.updated` wrote the event's own payload, so a late event, most likely a retry after we answered 500, wrote an older name, image or email over newer data. The row then disagreed with Clerk until the user's next change. A stale email is the costly case: email goes to an old address, and email is unique among `ACTIVE` users, so it can block another account or a link by email. Found in the user-profile review, where `PATCH /api/user/me` also changes names; the bug doesn't depend on that branch.

## Goals
1. However `user.updated` events are ordered or retried, the row ends up with Clerk's current name, image, verified primary email and last sign-in.
2. An event for a user deleted in Clerk since is acknowledged (200) and changes nothing.
3. If Clerk can't be reached, nothing is written and Svix retries (500).
4. A brief Clerk error (429, 5xx or a network failure) is retried in the request, so the update isn't delayed until Svix's next attempt. A 429's `Retry-After` is respected. The same retry covers every Clerk call in `user.created` and `/me`.
5. A `user.updated` that arrives while `user.created` is still failing isn't lost: it creates the row from Clerk's current data, and the late `user.created` retry never writes its older payload.

## Non-goals
- Ordering for `user.deleted`: it is final (a deleted row is never updated again).
- A reconciliation job comparing Clerk users with the database: goes with `apps/worker`.

## Anti-goals
- An older `user.updated` payload overwriting newer data (tested).
- A late `user.created` retry creating the row from its signup-time payload after a newer `user.updated` was acknowledged (tested).
- Writing an unverified email (the existing rule is kept).
- Acknowledging an event that wasn't applied because Clerk was down.

## Approaches
**A. Fetch the current user from Clerk on each `user.updated` (picked).** One Clerk API call per event; no schema change; order stops mattering. The webhook now depends on Clerk's API being up, which a 500 and Svix's retry cover.
**B. Store Clerk's `updated_at` in a new `User` column and skip older events.** No extra API call, but needs a migration and still trusts payload contents.
Who picked it: the user, from Claude's recommendation.

## Design
### Webhook (`POST /api/webhooks/clerk`)
Both `user.created` and `user.updated` start with `currentClerkUser(event.data.id)`: `clerkClient().users.getUser(id)` through `withClerkRetry`. The payload's fields aren't used.
- Clerk answers 404 → `null` → logged `gone from Clerk; ignored`, 200.
- Clerk answers 429 or 5xx, or can't be reached → retried after 200ms, then 1s (3 tries), or after a 429's `Retry-After` when that is longer. Still failing, or any other error → thrown → the handler's existing 500 path (logged with the Svix delivery id); Svix retries.

`user.created`:
1. `clerkUserInputFromUser(user)`; no verified primary email → 200, nothing created (`/me` creates it once verified).
2. `linkOrCreateUserFromClerk` as before: an existing row with this Clerk id is left unchanged, so a late retry never writes older data over a row `user.updated` or `/me` already wrote.

`user.updated`:
1. `updateUserFromClerk(clerkUserUpdateFromUser(user))` as before: only `ACTIVE` rows, email skipped on a unique conflict. A row was updated → done.
2. No row (`user.created` failed and hasn't been retried yet, and `/me` hasn't run): `clerkUserInputFromUser(user)`; no verified email → 200, nothing created. Otherwise `linkOrCreateUserFromClerk`, then `updateUserFromClerk` again: a row `user.created` or `/me` wrote from older data in between (or a row linked by email) gets the current data, and the last sign-in is set. A row kept as `DELETED` stays unchanged. When it created the row, it sends the signup emails (`sendSignupEmails`, as `user.created` and `/me` do), since the late `user.created` will find the row and send nothing.

The flow this fixes: `user.created` answered 500 → a `user.updated` arrives before Svix's retry, found no row and was answered 200 (lost) → the retry created the row from the signup-time payload, out of date until the user's next change.

### `apps/api/lib/clerk.ts`
- `clerkUserUpdateFromUser(user)`: name and image (missing → `""`), verified primary email only (unverified → left out, the stored one is kept), `lastSignInAt` → `Date`.
- `currentClerkUser(clerkId)`: the fetch above, through `withClerkRetry`; `null` on 404. Replaces `currentClerkUserUpdate`.
- `clerkUserInputFromJSON` removed: nothing reads the payload any more; its email and referral tests moved to `clerkUserInputFromUser`.
- `withClerkRetry(call, { delaysMs = [200, 1000], maxRetryAfterMs = 2000, sleep })`: retries Clerk API errors with status 429 or 5xx, and Clerk errors without a status: the SDK wraps a failed fetch (DNS, connection reset) that way. A 429's `Retry-After` (the SDK's `error.retryAfter`, in seconds) replaces the planned delay when longer; over 2s, it gives up at once and leaves the retry to Svix (or the client). 404, other 4xx and non-Clerk errors (bugs) are thrown at once; after the last try, the last error is thrown. About 1.2s at worst without `Retry-After`, about 4s with it, well inside Svix's response timeout.
- Used by every Clerk API call in `apps/api`: `currentClerkUser` (user.created, user.updated), `clerkUserExists` (user.created's and `/me`'s check on a leftover row's old account) and `/me`'s `getUser`.
- `clerkUserUpdateFromJSON` removed (no other user).

### Config
None new: uses `CLERK_SECRET_KEY`, which the API already needs.

## Calls made by Claude
- A `user.updated` for a user Clerk no longer has is answered 200 rather than 500, since a retry would get the same 404 (2026-12-06).
- The fix lives in `apps/api/lib/clerk.ts` next to the other Clerk mappers, not in `@laneta/core` (2026-12-06).
- `user.updated` re-runs `updateUserFromClerk` after `linkOrCreateUserFromClerk` even when it created the row: one extra query, but it sets the last sign-in and covers a row written by another delivery in between, without a separate branch (2026-12-08).

## Changelog

### 2026-12-08: merged in #24
- **Why:** PR [#24](https://github.com/NivSolomon-Socal/LaNeta/pull/24) was merged into `main` (merge commit `9aac99d`, 2026-12-08 12:23 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-08: main merged in (email)
- **Why:** PR #24 had conflicts with `main` after the email PR (#26) merged. **Asked by:** the user.
- **Changed:** merged `origin/main`. Conflicts: the webhook test's `beforeEach`/`afterEach` (kept the Clerk mock resets and the email outbox setup) and the build-log index (this step stays 19; main's rows move to 20-22). Main sends the signup emails only from the call that creates the row; `user.updated` can now create it, so it sends them too when it does, otherwise the welcome email would be lost. Main's `user.created` email tests set Clerk's current user.
- **Commits:** `6c9ad48` Merge origin/main into clerk-webhook-order
- **Files:** `apps/api/app/api/webhooks/clerk/route.ts`, `apps/api/app/api/webhooks/clerk/route.test.ts`, `docs/build-log/README.md`.
- **Tests:** api 165 → 172 (the new cases are main's email tests; this merge only adds checks). New checks: `user.updated` that creates the row sends the welcome and team emails; in the lost-update flow they go out once, and the late `user.created` sends nothing; a row another delivery wrote mid-create sends nothing; "links an existing row sends no signup emails" now really links (it passed only because Clerk answered 404).
- **Checked:** `pnpm lint` and `pnpm test` for the whole repo (db 2, core 169, redis 38, api 172) green.

### 2026-12-08: user.created reads Clerk's current user; user.updated creates a missing row
- **Why:** a flow check found a lost update: when `user.created` failed (500) and a `user.updated` arrived before Svix's retry, `updateUserFromClerk` found no row and we answered 200, so Svix never resent it; the late `user.created` then created the row from its signup-time payload. Only `/me` running in between avoided it (e.g. not when the user closed the tab, or the change came from Clerk's dashboard or an OAuth profile sync). **Asked by:** the user.
- **Changed:** `user.created` builds the user from `currentClerkUser` (404 → 200, nothing created; Clerk down → 500). `user.updated` with no row creates it from the current data, then syncs again. `currentClerkUserUpdate` → `currentClerkUser`; `clerkUserInputFromJSON` removed.
- **Commits:** `3720531` clerk-webhook-order: user.created reads Clerk's current user; user.updated creates a missing row
- **Files:** `apps/api/app/api/webhooks/clerk/route.ts`, `apps/api/lib/clerk.ts`, `apps/api/app/api/webhooks/clerk/route.test.ts`, `apps/api/lib/clerk.test.ts`.
- **Tests:** api 156 → 165. New: failed `user.created` → `user.updated` → late `user.created` retry ends with the newest name; `user.updated` for a user we don't have creates it (current name, last sign-in, Free plan); a row another delivery wrote with older data mid-create is synced; no verified email → nothing created; a `DELETED` row stays unchanged; `user.created` uses current data over its payload, ignores a user gone from Clerk, and answers 500 when Clerk is down. The old "user we don't have is acknowledged" test now expects the row. `user.created` tests set Clerk's current user; the old-account outage test makes only that account unreachable. Three of the new tests fail against the previous route.
- **Checked:** `pnpm lint` (tsc) and `pnpm test` for api (165) green.

### 2026-12-08: retry covers network failures, Retry-After, user.created and /me
- **Why:** a pre-review check found three gaps, each reproduced against the real Clerk SDK with a stubbed `fetch`: a network failure reaches us as a Clerk error without a status and was not retried; a 429's `Retry-After` was ignored (retried after 200ms when Clerk asked for 3s); `clerkUserExists` (user.created's link check) and `/me`'s `getUser` had no retry at all. **Asked by:** the user.
- **Changed:** `withClerkRetry` retries status-less Clerk errors, waits for `Retry-After` up to 2s and gives up when it asks for longer, and takes an options object (`delaysMs`, `maxRetryAfterMs`, `sleep`). `clerkUserExists` and `/me`'s `getUser` go through it.
- **Commits:** `1dff7dd` clerk-webhook-order: Clerk retry covers network failures, Retry-After, user.created and /me
- **Files:** `apps/api/lib/clerk.ts`, `apps/api/app/api/user/me/route.ts`, `apps/api/lib/clerk.test.ts`, `apps/api/app/api/webhooks/clerk/route.test.ts`, `apps/api/app/api/user/me/route.test.ts`.
- **Tests:** api 145 → 156. The misleading "doesn't retry a non-Clerk `fetch failed`" case is replaced: the SDK never throws that. New: network failure retried; `Retry-After` longer, shorter and over the cap; the real SDK (stubbed `fetch`) reads the `Retry-After` header, retries a failed fetch, and `clerkUserExists` retries a 429 and answers 404 without retrying; webhook `user.created` retries the old-account check and answers 500 when Clerk stays down; `/me` retries a 429 and gives up after 3 tries.
- **Checked:** `pnpm lint` (tsc), `pnpm test` (db 2, core 122, redis 38, api 156), `pnpm build` for api, all green.


### 2026-12-06: quick retry on 429 and 5xx
- **Why:** a brief Clerk error made the update wait for Svix's next attempt (seconds to hours). **Asked by:** the user.
- **Changed:** `withClerkRetry` in `apps/api/lib/clerk.ts`; `currentClerkUserUpdate` uses it. A longer outage still ends in 500 and a Svix retry.
- **Commits:** `66e39eb` clerk-webhook-order: retry user.updated's Clerk call on 429 and 5xx
- **Files:** `apps/api/lib/clerk.ts`, `apps/api/lib/clerk.test.ts`, `apps/api/app/api/webhooks/clerk/route.test.ts`.
- **Tests:** api 88 → 96. New: `withClerkRetry` retries 429/500/503, gives up after 3 tries with the last error, doesn't retry 404, 400 or a non-Clerk error; webhook: one 503 then 200 and synced. The Clerk-unreachable test now checks 3 calls.
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green.

### 2026-12-06: PR opened
- **Why:** ready for review. **Asked by:** the user.
- **Changed:** PR #24 opened into `main`; status and `MIGRATION.md` row updated. No code change.

### 2026-12-06: first version
- **Why:** out-of-order or retried `user.updated` deliveries could overwrite newer user data. **Asked by:** the user (approach A from the user-profile review).
- **Changed:** `user.updated` syncs Clerk's current user instead of the payload; 404 → 200 and no change; Clerk unreachable → 500.
- **Commits:** `11e2766` clerk-webhook-order: user.updated syncs Clerk's current user, not the event payload
- **Files:** `apps/api/app/api/webhooks/clerk/route.ts`, `apps/api/lib/clerk.ts`, `apps/api/app/api/webhooks/clerk/route.test.ts`, `apps/api/lib/clerk.test.ts`.
- **Tests:** api 84 → 88. New: out-of-order delivery keeps the newer name; user gone from Clerk → 200, row unchanged; Clerk unreachable → 500, row unchanged; Clerk user we don't have → 200. Sync test now reads Clerk's state; mapper tests moved to `clerkUserUpdateFromUser`.
- **Checked:** `pnpm lint`, `tsc --noEmit`, `pnpm test`, `pnpm build` green.

## Implementation
| Path | Role |
|---|---|
| `apps/api/app/api/webhooks/clerk/route.ts` | `user.created` and `user.updated` fetch the current user; `user.updated` creates a missing row |
| `apps/api/lib/clerk.ts` | `currentClerkUser`, `clerkUserInputFromUser`, `clerkUserUpdateFromUser`, `withClerkRetry` (also used by `clerkUserExists`) |
| `apps/api/app/api/user/me/route.ts` | `getUser` through `withClerkRetry` |
| `apps/api/app/api/webhooks/clerk/route.test.ts` | Clerk mock holds each user's current state; order, 404, outage and missing-row tests |

- Commits, oldest first:
  - `11e2766` 2026-12-06 clerk-webhook-order: user.updated syncs Clerk's current user, not the event payload
  - `e3d0061` 2026-12-06 clerk-webhook-order: build log and MIGRATION.md
  - `2de2df7` 2026-12-06 clerk-webhook-order: build log - PR opened
  - `66e39eb` 2026-12-06 clerk-webhook-order: retry user.updated's Clerk call on 429 and 5xx
  - `cb1782a` 2026-12-06 clerk-webhook-order: build log - quick Clerk retry
  - `44a31a3` 2026-12-07 Merge origin/main into clerk-webhook-order
  - `47f5321` 2026-12-07 Merge origin/main into clerk-webhook-order
  - `1dff7dd` 2026-12-08 clerk-webhook-order: Clerk retry covers network failures, Retry-After, user.created and /me
  - `1bc6e10` 2026-12-08 clerk-webhook-order: build log and architecture - Clerk retry covers network, Retry-After, user.created and /me
  - `3720531` 2026-12-08 clerk-webhook-order: user.created reads Clerk's current user; user.updated creates a missing row
  - `f228b75` 2026-12-08 clerk-webhook-order: build log and architecture - user.created reads Clerk's current user; user.updated creates a missing row
  - `6c9ad48` 2026-12-08 Merge origin/main into clerk-webhook-order

## Verification
`pnpm lint` (tsc), `pnpm test` (db 2, core 122, redis 38, api 156) and `pnpm build` (api) green on 2026-12-08 at `1dff7dd`; at `3720531`, api `pnpm lint` and `pnpm test` (165) green (only `apps/api` changed); at `6c9ad48` (main merged in), `pnpm lint` and `pnpm test` for the whole repo green (db 2, core 169, redis 38, api 172). Not checked against live Clerk: route tests mock `users.getUser`; the retry's unit tests run the real SDK against a stubbed `fetch`.

## Open issues & follow-ups
- A live check with a real Clerk webhook (e.g. via `/manual-test`) before or after deploy.
