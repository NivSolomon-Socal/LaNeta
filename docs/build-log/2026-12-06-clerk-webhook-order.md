# Clerk webhook order: `user.updated` syncs Clerk's current user

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `clerk-webhook-order` |
| **PR** | [#24](https://github.com/NivSolomon-Socal/LaNeta/pull/24) → `main` |
| **Dates** | started 2026-12-06 |
| **Last updated** | 2026-12-06 |
| **Last logged commit** | `66e39eb` clerk-webhook-order: retry user.updated's Clerk call on 429 and 5xx |
| **Tests** | db 2, core 122, api 96 (2026-12-06) |
| **Depends on** | auth (Clerk webhook, `updateUserFromClerk`), user soft delete (`updateUserFromClerk` only updates `ACTIVE` rows); both on `main` |

## Why
Clerk sends webhooks through Svix, which doesn't deliver them in order and retries a failed delivery for about a day. `user.updated` wrote the event's own payload, so a late event, most likely a retry after we answered 500, wrote an older name, image or email over newer data. The row then disagreed with Clerk until the user's next change. A stale email is the costly case: email goes to an old address, and email is unique among `ACTIVE` users, so it can block another account or a link by email. Found in the user-profile review, where `PATCH /api/user/me` also changes names; the bug doesn't depend on that branch.

## Goals
1. However `user.updated` events are ordered or retried, the row ends up with Clerk's current name, image, verified primary email and last sign-in.
2. An event for a user deleted in Clerk since is acknowledged (200) and changes nothing.
3. If Clerk can't be reached, nothing is written and Svix retries (500).
4. A brief Clerk error (429 or 5xx) is retried in the request, so the update isn't delayed until Svix's next attempt.

## Non-goals
- Ordering for `user.created` and `user.deleted`: `user.created` already links or creates idempotently, and `user.deleted` is final (a deleted row is never updated again).
- A reconciliation job comparing Clerk users with the database: goes with `apps/worker`.

## Anti-goals
- An older `user.updated` payload overwriting newer data (tested).
- Writing an unverified email (the existing rule is kept).
- Acknowledging an event that wasn't applied because Clerk was down.

## Approaches
**A. Fetch the current user from Clerk on each `user.updated` (picked).** One Clerk API call per event; no schema change; order stops mattering. The webhook now depends on Clerk's API being up, which a 500 and Svix's retry cover.
**B. Store Clerk's `updated_at` in a new `User` column and skip older events.** No extra API call, but needs a migration and still trusts payload contents.
Who picked it: the user, from Claude's recommendation.

## Design
### Webhook (`POST /api/webhooks/clerk`, `user.updated`)
1. `currentClerkUserUpdate(event.data.id)`: `clerkClient().users.getUser(id)` mapped by `clerkUserUpdateFromUser`. The payload's fields aren't used.
2. Clerk answers 404 → `null` → logged `gone from Clerk; ignored`, 200.
3. Clerk answers 429 or 5xx → retried by `withClerkRetry` after 200ms, then 1s (3 tries). Still failing, or any other error → thrown → the handler's existing 500 path (logged with the Svix delivery id); Svix retries.
4. Otherwise `updateUserFromClerk(update)` as before: only `ACTIVE` rows, email skipped on a unique conflict.

### `apps/api/lib/clerk.ts`
- `clerkUserUpdateFromUser(user)`: name and image (missing → `""`), verified primary email only (unverified → left out, the stored one is kept), `lastSignInAt` → `Date`.
- `currentClerkUserUpdate(clerkId)`: the fetch above, through `withClerkRetry`.
- `withClerkRetry(call, delaysMs = [200, 1000])`: retries only Clerk API errors with status 429 or 5xx; 404, other 4xx and non-Clerk errors (e.g. a network failure) are thrown at once; after the last try, the last error is thrown. About 1.2s at worst, well inside Svix's response timeout. `clerkUserExists` (user.created, `/me`) doesn't use it.
- `clerkUserUpdateFromJSON` removed (no other user).

### Config
None new: uses `CLERK_SECRET_KEY`, which the API already needs.

## Calls made by Claude
- A `user.updated` for a user Clerk no longer has is answered 200 rather than 500, since a retry would get the same 404 (2026-12-06).
- The fix lives in `apps/api/lib/clerk.ts` next to the other Clerk mappers, not in `@laneta/core` (2026-12-06).

## Changelog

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
| `apps/api/app/api/webhooks/clerk/route.ts` | `user.updated` fetches the current user before syncing |
| `apps/api/lib/clerk.ts` | `currentClerkUserUpdate`, `clerkUserUpdateFromUser`, `withClerkRetry` |
| `apps/api/app/api/webhooks/clerk/route.test.ts` | Clerk mock holds each user's current state; order, 404 and outage tests |

- Commits, oldest first:
  - `11e2766` 2026-12-06 clerk-webhook-order: user.updated syncs Clerk's current user, not the event payload
  - `e3d0061` 2026-12-06 clerk-webhook-order: build log and MIGRATION.md
  - `2de2df7` 2026-12-06 clerk-webhook-order: build log - PR opened
  - `66e39eb` 2026-12-06 clerk-webhook-order: retry user.updated's Clerk call on 429 and 5xx

## Verification
`pnpm lint`, `tsc --noEmit`, `pnpm test` (db 2, core 122, api 96) and `pnpm build` green on 2026-12-06. Not checked against live Clerk: the tests mock `users.getUser`.

## Open issues & follow-ups
- A live check with a real Clerk webhook (e.g. via `/manual-test`) before or after deploy.
