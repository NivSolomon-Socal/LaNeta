# User soft delete: keep deleted users as `DELETED`, delete what they own

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `user-soft-delete` |
| **PR** | [#21](https://github.com/NivSolomon-Socal/LaNeta/pull/21) → `main` |
| **Dates** | started 2026-12-06 |
| **Depends on** | db-changes (`User.status`, user foreign keys, email unique among `ACTIVE` users), auth (#3, `deleteUserByClerkId` and the Clerk webhook) |

## Why
`db-changes` added `User.status` (`ACTIVE`/`DELETED`) and `deletedAt` for soft delete, and its `MIGRATION.md` row says the delete logic follows after auth. On `main`, Clerk `user.deleted` still hard-deleted the row; when other rows referenced the user (a segment, a Tremendous order) the delete failed and the row stayed as it was, still `ACTIVE` with onboarding completed. The onboarding PR review asked that a deleted user no longer has onboarding completed.

## Goals
1. On `user.deleted` the User row is kept, with its core details (name, email, phone number, time zone, attribution), as `status: DELETED` with `deletedAt` and `onboardingCompleted: false`.
2. Every row the user owns in other tables is deleted: the same data laneta-server's hard delete removed through cascades.
3. Like and reply counters on other users' comments stay correct.
4. A repeated or simultaneous delivery changes nothing.
5. A new table that references `User` can't be added without deciding what happens to it on delete.

## Non-goals
- Clearing the user's personal details on the row: decided by the user, the row keeps them for history.
- An admin "restore user" action.
- Clearing `email`, `phoneNumber` or `timeZone` on delete: decided by the user, they stay on the row. `phoneNumber` exists only on `onboarding` for now; the delete never writes it, so it is kept there too.

## Anti-goals
- A delete that leaves rows the user owned in other tables (checked by tests, including one that reads the database's foreign keys).
- Losing payout or admin records: Tremendous orders, audit logs, campaigns and segments stay.
- A deleted user who can still sign in or be updated by Clerk.

## Approaches
**A. Reset onboarding only when the hard delete is blocked.** Small, but keeps the hard delete and leaves the schema's soft-delete design unused.
**B. Soft delete (picked).** What the schema was built for; fixes the review point at its source. Picked by the user.

## Design
### Data
No migration: `status`, `deletedAt` and the partial unique index on `email` (`ACTIVE` only) are already on `main`. The schema comment on `UserStatus` now describes the behaviour.

### `deleteUserByClerkId` (`@laneta/core/users`), one transaction
1. **Claim:** `updateManyAndReturn({ where: { clerkId, status: "ACTIVE" } })` sets `DELETED`, `deletedAt`, `onboardingCompleted: false`. No row → return `null` (unknown or already deleted), nothing else runs.
2. **Comments marked removed, not deleted:** the user's comments get `status: removed` (like a user removing their own comment; content stays). Deleting them would also delete other users' replies, likes and reports under them through the `parentId`/`commentId` cascades; decided by the user to keep those threads.
3. **Delete owned rows:** preferences, email logs, watchlist, point transactions, user points, station claims, referral code, social follow claims, post submissions, the user's comment likes, reports and comment ban.
4. **Recount** `likesCount` / `repliesCount` on the comments the user liked or replied to, with laneta-server's rules (replies with status `removed` don't count).
5. **Unlink** `TelegramUser.userId`.
6. **Kept:** Tremendous orders (the database clears their link to the deleted station claim), audit logs, campaigns and segments the user created, other users' `referredBy` codes.

### Webhook and other users code
- `POST /api/webhooks/clerk` `user.deleted`: always 200 unless something unexpected fails (500, Svix retries). The "blocked by other rows" case can't happen anymore: `UserDeleteBlockedError` and its branch are removed.
- `updateUserFromClerk` only updates `ACTIVE` rows.
- Already on `main`: `withAuth` answers 401 for a deleted user; re-signup with the same email links only `ACTIVE` rows, so it creates a new row.

## Calls made by Claude
- A deleted user's comments keep their text when marked removed, as when a user removes their own comment; read routes (not ported yet) must hide `removed` comments.
- `onboardingCompletedAt` is kept as history (when they had completed it); only the flag is reset.
- The guard test reads foreign keys from `pg_constraint` (Prisma 7's generated client has no DMMF).
- The default 5 s interactive-transaction timeout is kept: every delete is on an indexed `userId`.

## Implementation
- `packages/core/src/users/service.ts`: `deleteUserByClerkId` rewritten, `updateUserFromClerk` filters on `ACTIVE`, `UserDeleteBlockedError` removed.
- `apps/api/app/api/webhooks/clerk/route.ts`: blocked branch removed, log text updated.
- `packages/db/prisma/schema.prisma`: comment only.
- Commits:
  - `4099b47` user-soft-delete: keep deleted users as DELETED, delete what they own
  - user-soft-delete: keep a deleted user's comments as removed instead of deleting them

## Verification
- `pnpm test --force` 95/95 on 2026-12-06 after keeping comments as removed (core 23, api 70, db 2); lint ✅ · `tsc` ✅ for core and api. First run: 95/95, build ✅.
- Core tests on the real test DB: core details kept (name, email, avatar, time zone, attribution) and onboarding reset; one row in every owned table deleted, the user's comments marked removed with other users' replies, likes and reports under them kept, counters recounted, Telegram unlinked, Tremendous order / segment / campaign / audit log kept; repeat and 5 simultaneous deliveries delete once; `user.updated` ignores a deleted user; the same email signs up again as a new `ACTIVE` row; every foreign key to `User` is listed as deleted, unlinked, marked removed or kept.
- API tests: `user.deleted` keeps the row as `DELETED` and removes preferences; a user referenced by a segment is soft-deleted (200) and the segment kept; a repeated delivery is acknowledged and changes nothing.

## Open issues & follow-ups
- Any future query that lists users (admin, campaigns, segments) must filter on `status` or show deleted users on purpose.
- `onboarding` adds `phoneNumber`; it is kept on delete (no code change needed). Once both PRs are on `main`, add `phoneNumber` to the "keeps the row with its core details" test (marked with a comment there).
