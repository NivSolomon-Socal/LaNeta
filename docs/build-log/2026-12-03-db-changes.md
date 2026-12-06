# DB changes: remove admin reports and support tickets; user status; decimals; user links; case-insensitive email

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `db-changes` |
| **PR** | [#18](https://github.com/NivSolomon-Socal/LaNeta/pull/18) → `main` (planned as squash and merge; merged with a merge commit, `6469005`) |
| **Dates** | started 2026-12-03 · merged 2026-12-03 (13:14 UTC) |
| **Depends on** | Postgres + Prisma (#2) |

## Why
The schema was copied unchanged from `laneta-server`, including features the monorepo won't migrate. Admin reports and support tickets are out (decided by the user), so their tables are removed instead of being carried forward. `Campaign`, `CampaignStep` and `CampaignRecipient` were removed at first, then kept (also decided by the user): `Campaign` and `CampaignStep` first, `CampaignRecipient` later.

Points and prices were `Float`. Rewards are fractional (0.5, 0.1, 0.01), and floats drift: three 0.1s add up to 0.30000000000000004, which a balance or an unlock threshold can't afford.

The schema also had gaps the old server lived with: a deleted user's row could only be hard-deleted (no status to keep it as `DELETED`), user ids on `TremendousOrder` and `TelegramUser` were plain text with no foreign key, so they could point to users that no longer exist, and `User.email` was unique only in its exact casing, so `ana@x.com` and `ANA@x.com` could be two accounts. Whether the user or Claude chose to fix these in this step is not recorded.

## Goals
1. Remove the admin-report and support-ticket models and enums from the schema; keep `Campaign`, `CampaignStep`, `CampaignRecipient` and their enums.
2. Remove every reference to them from the models that stay (`User`).
3. Store points and money as exact decimals, and fix any existing drift in the cached point totals.
4. Add a user status, so a deleted user's row can be kept as `DELETED` (the delete logic itself is a later step).
5. Make user ids that were plain text into real foreign keys, and make `User.email` unique regardless of case among active users, enforced by the database, so a deleted user's address can sign up again.
6. Keep the migration history valid from an empty database, with no drift against the schema.

## Non-goals
- `Segment` and `AudienceType` stay (decided by the user), even though campaigns were their main use.
- `CommentReport` stays: it is a user reporting a comment, not an admin report.
- `UserPreferences.amountToBet` stays `Float` for now: `/me` reads it on `auth` (#3) and `user-profile` (#7) writes it. Change it after those merge, with a number conversion in the response.
- The other schema findings from the review (Telegram `RESTRICT` links, table retention, redundant indexes) come later.

## Anti-goals
- The migrations must not run against a database that `laneta-server` still uses: the first one deletes the data of the removed features, and the decimal and citext migrations change the types of columns it writes.

## Design
### Data
| Area | Models removed | Enums removed |
|---|---|---|
| Admin reports | `Report` | `ReportType` |
| Support tickets | `SupportTicket`, `SupportMessage` | `TicketStatus`, `MessageDirection` |

- `User` loses `reports`, `supportTickets` and `supportMessages`; `campaignsCreated` stays.
- Kept unchanged, as on `main`: `Campaign`, `CampaignStep`, `CampaignRecipient`, `CampaignStatus`, `CampaignStepStatus`, `CampaignStepTrigger`, `CampaignRecipientStatus`, their `recipients` lists, and `EmailLog.campaignId` / `campaignStepId` / `campaignRecipient`. `EmailLog` is unchanged.
- Migration `20261203090000_remove_reports_support`: destructive (`DROP TABLE`, `DROP TYPE`), with a warning header. It was rewritten (and renamed) twice, when `Campaign` / `CampaignStep` and then `CampaignRecipient` came back, before any real database had applied it (the local dev DB was checked), so the history never drops and recreates them. The local test DB `laneta_test` had applied the earlier version, so it was dropped and recreated (with the user's approval).

### Points and price
| Column | From | To |
|---|---|---|
| `RewardTask.points`, `PointTransaction.points`, `UserPoints.totalPoints`, `RewardStation.pointsRequired` | `Float` | `Decimal(12, 2)` |
| `Subscription.price` | `Float` | `Decimal(10, 2)` |

- Migration `20261203130000_points_and_price_to_decimal`: the cast rounds every value to 2 decimals, then every `UserPoints.totalPoints` is recalculated as the sum of the user's `PointTransaction` rows (revoked points are stored negative). A total with no transactions behind it becomes 0.
- The old server already updates the total in the same transaction as each point transaction (earned, bonus, revoked). The rewards port must keep that in one core function, the only writer of points (rule added to `MIGRATION.md`).
- `TremendousOrder.manuallyMarkedBy` stays plain text (not part of this change).
- Prisma returns `Decimal` objects for these columns, not numbers: the API converts them when rewards are ported.

### User status
- `enum UserStatus { ACTIVE, DELETED }`; `User.status` (default `ACTIVE`, indexed) and `deletedAt`. A deleted user keeps their real email (see "Email unique among active users").
- Migration `20261203120000_add_user_status`: additive, existing users become `ACTIVE`. It was first committed on `auth` (`1986fc0`) and moved here, byte-for-byte identical, so databases that already applied it see the same migration.
- The soft-delete logic (`deleteUserByClerkId` keeping the row as `DELETED` and deleting what the user owns) was reverted from `auth` (`d51fd97`). It needs `auth`'s user code and this schema, so it follows in its own step after #3 and this branch merge; the work is kept on the local branch `user-soft-delete`.

### User links and email
| Column | Now points to | On delete |
|---|---|---|
| `TremendousOrder.userId` | `User` | `RESTRICT` (payout records keep their user) |
| `TremendousOrder.createdByAdminId` | `User` | `RESTRICT` |
| `TremendousOrder.approvedByAdminId` | `User` | `SET NULL` |
| `TelegramUser.userId` | `User` | `SET NULL` |

- `User.email` is `citext` (extension created by the migration): `ana@x.com` and `ANA@x.com` are the same email for every writer, and lookups by email ignore case. Its uniqueness is limited to `ACTIVE` users by migration 5 (see below).
- Migration `20261203140000_user_links_and_citext_email` stops with an error, changing nothing, when emails differ only in case or a `TremendousOrder` points to a missing user. Optional links to missing users (`approvedByAdminId`, `TelegramUser.userId`) are set to null.

### Email unique among active users
- Decided by the user: a deleted user keeps their real `email`, and the database allows at most one `ACTIVE` user per email. This replaces the first design, where deletion moved the email to `originalEmail` and wrote a placeholder in `email`.
- Schema: `email` loses `@unique`; `@@unique([email], where: raw("status = 'ACTIVE'"))` (Prisma preview feature `partialIndexes`, Prisma 7.10.1) and `@@index([email])` for lookups of any status. `originalEmail` is removed.
- Allowed: any number of `DELETED` rows with the same email, plus one `ACTIVE` row. Rejected: a second `ACTIVE` row, or a `DELETED` row set back to `ACTIVE` while another `ACTIVE` row has the email. Case-insensitive through `citext`.
- **Rule for every query by email: include `status: "ACTIVE"`** (or ask for `DELETED` on purpose). Prisma still accepts `findUnique({ where: { email } })`, and with several rows it returned the `DELETED` one (checked on a temporary database). With `status: "ACTIVE"` in `where`, `findUnique` returns the active user.
- Migration `20261203150000_email_unique_for_active_users`: drops the full unique index and `originalEmail`, creates the partial unique index and the plain index. `20261203120000_add_user_status` stays unchanged (it must match `auth`'s copy), so the history adds `originalEmail` and then removes it. Safe on existing data: every row is `ACTIVE` and emails are already unique.
- Existing code that looks users up by email alone (`linkOrCreateUserFromClerk` on `auth`, the older copies on `onboarding` and `user-profile`) stays correct until a row is `DELETED`, which only the soft-delete step does. That step adds the `status` filter.

### Tracker
- `MIGRATION.md`: Custom reports marked `deferred` (not migrating); Campaigns stays `todo`; admin core notes to skip the support-ticket routes and the inbound-email ticket code in `routes/resendWebhook.js`;

## Ops, in order
If a local `laneta_test` from another checkout that already applied `20261203090000_remove_campaign_recipients_reports_support`, the renamed migration fails there: drop and recreate that test database.

0. If `user_links_and_citext_email` stops on duplicates or orphans: fix the rows it names, run `prisma migrate resolve --rolled-back 20261203140000_user_links_and_citext_email`, then deploy again.
1. Local dev DB: `pnpm --filter @laneta/db db:deploy` when ready. Branches that still have the old schema (`auth`, `onboarding`, `user-profile`) don't use these tables, so they keep working.
2. Before any shared or production database: confirm `laneta-server` no longer needs these tables.

## Calls made by Claude
- The removal migration was generated with `prisma migrate diff` (old schema → new) instead of `prisma migrate dev`, so the local dev DB, which may carry `add_user_phone_number` from other branches, was not touched.
- The schema was edited without `prisma format`, so the diff holds only the intended changes (against `main`: 33 lines added, 84 removed).
- The empty "Reports" and "Support Tickets" section headers were removed with their models.
- The partial unique index keeps Prisma's default name `User_email_key`, so the name doesn't change for anything that refers to it.
- `@@index([email])` added next to the partial unique index, which only covers `ACTIVE` rows, so finding a deleted user by email doesn't scan the table.

## Implementation
- `packages/db/prisma/schema.prisma`: reports and support tickets removed; user status; decimals; user foreign keys; `citext` email.
- Migrations, in order: `20261203090000_remove_reports_support`, `20261203120000_add_user_status`, `20261203130000_points_and_price_to_decimal`, `20261203140000_user_links_and_citext_email`, `20261203150000_email_unique_for_active_users`.
- `MIGRATION.md`, `docs/build-log/README.md`: updated.
- Commits:
  - `0a52cb9` remove campaigns, admin reports and support tickets
  - `4d99adf` points and price as exact decimals
  - `0e4a776` user status, user foreign keys, case-insensitive email
  - `5babf36` keep Campaign and CampaignStep
  - `537b595` build log entry, PR open
  - `379fd8d` keep CampaignRecipient
  - email unique among active users (this commit)

## Verification
The data checks below were one-off runs on temporary databases. They are not saved as tests in the repo, so they don't run again in `pnpm turbo test`.

- After keeping `CampaignRecipient`: from empty with no drift; a campaign, its step, an `EmailLog` and a `CampaignRecipient` linked to all three (status `sent`) survived all four migrations, while `Report`, `SupportTicket` and `SupportMessage` were dropped. `git diff main` on the schema shows no campaign changes.
- User links and citext on temporary databases: clean data migrated (orphan optional links cleared, `ANA@X.COM` finds `ana@x.com`, a case duplicate is rejected, a user with payout orders can't be hard-deleted, no drift); case-duplicate emails and an orphan order each stopped the migration with the offending values named.
- Decimal migration on a temporary database with float data: transactions 0.1, 0.1, 0.1, 0.01, -0.1 became exact; a drifted total 5.123456 was recalculated to 0.21; a station at 0.30000000000000004 became 0.30; a price of 99.999 became 100.00. A total of 7 with no transactions became 0.00. Then no drift against the schema.
- Email unique among active users, on a temporary database: all five migrations applied from empty with no drift; two `DELETED` rows and one `ACTIVE` row with `ana@x.com` (one written `ANA@x.com`) accepted; a second `ACTIVE` `ANA@X.COM` rejected; a `DELETED` row set back to `ACTIVE` rejected; a lookup by email uses `User_email_idx`. `findUnique({ where: { email } })` returned the `DELETED` row three times out of three; with `status: "ACTIVE"` it returned the active one. The temporary database was dropped.
- Throwaway merge with `auth` (never pushed): no conflicts; `pnpm turbo lint test build --force` 8/8 green, core 16, api 62, db 2.
- `prisma validate`: valid.
- On a temporary database: all migrations applied from empty, and `prisma migrate diff` from the database to the schema printed an empty migration (no drift). The temporary database was dropped afterwards.
- `pnpm turbo lint test build --force`: 6/6 tasks green; db tests 2, api tests 3, with the test DB set up through the new migration.

## Open issues & follow-ups
- Soft delete for users (logic + tests) after #3 and this branch merge: start from the local branch `user-soft-delete`, but drop its placeholder email and `originalEmail`: the row keeps its email. Add `findActiveUserByEmail` in `@laneta/core/users`, the `status: "ACTIVE"` filter on every email lookup, and a lint rule that fails a user query with `email` in `where` and no `status`. Its schema-reading test must list `TremendousOrder` and `TelegramUser` as kept on purpose, now that their user links are foreign keys.
- Before deploying to a database with real balances: list users whose stored total differs from their transactions, because the migration resets those totals.
- `amountToBet` to `Decimal` after #3 and #7 merge.
