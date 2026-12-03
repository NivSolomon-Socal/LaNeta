# DB changes: remove campaigns, admin reports and support tickets; points and price as decimals

| | |
|---|---|
| **Status** | 🔵 branch only |
| **Branch** | `db-changes` |
| **PR** | none yet |
| **Dates** | started 2026-12-03 |
| **Depends on** | Postgres + Prisma (#2) |

## Why
The schema was copied unchanged from `laneta-server`, including features the monorepo won't migrate. Campaigns, admin reports and support tickets are out (decided by the user), so their tables are removed instead of being carried forward.

Points and prices were `Float`. Rewards are fractional (0.5, 0.1, 0.01), and floats drift: three 0.1s add up to 0.30000000000000004, which a balance or an unlock threshold can't afford.

## Goals
1. Remove the campaign, admin-report and support-ticket models and enums from the schema.
2. Remove every reference to them from the models that stay (`User`, `EmailLog`).
3. Store points and money as exact decimals, and fix any existing drift in the cached point totals.
4. Keep the migration history valid from an empty database, with no drift against the schema.

## Non-goals
- `Segment` and `AudienceType` stay (decided by the user), even though campaigns were their main use.
- `CommentReport` stays: it is a user reporting a comment, not an admin report.
- `UserPreferences.amountToBet` stays `Float` for now: `/me` reads it on `auth` (#3) and `user-profile` (#7) writes it. Change it after those merge, with a number conversion in the response.
- The other schema findings from the review (missing foreign keys, case-insensitive email, Telegram `RESTRICT` links, table retention, redundant indexes) come later.

## Anti-goals
- The migration must not run against a database that `laneta-server` still uses for these features: it deletes their data.

## Design
### Data
| Area | Models removed | Enums removed |
|---|---|---|
| Campaigns | `Campaign`, `CampaignStep`, `CampaignRecipient` | `CampaignStatus`, `CampaignStepStatus`, `CampaignStepTrigger`, `CampaignRecipientStatus` |
| Admin reports | `Report` | `ReportType` |
| Support tickets | `SupportTicket`, `SupportMessage` | `TicketStatus`, `MessageDirection` |

- `User` loses `campaignsCreated`, `reports`, `supportTickets` and `supportMessages`. As a side effect, two of the three `ON DELETE RESTRICT` links that blocked deleting an admin are gone; `Segment.createdBy` remains.
- `EmailLog` loses `campaignId`, `campaignStepId` and `campaignRecipient`, plus their two indexes.
- Migration `20261203090000_remove_campaigns_reports_support`: destructive (`DROP TABLE`, `DROP COLUMN`, `DROP TYPE`), with a warning header.

### Points and price
| Column | From | To |
|---|---|---|
| `RewardTask.points`, `PointTransaction.points`, `UserPoints.totalPoints`, `RewardStation.pointsRequired` | `Float` | `Decimal(12, 2)` |
| `Subscription.price` | `Float` | `Decimal(10, 2)` |

- Migration `20261203130000_points_and_price_to_decimal`: the cast rounds every value to 2 decimals, then every `UserPoints.totalPoints` is recalculated as the sum of the user's `PointTransaction` rows (revoked points are stored negative). A total with no transactions behind it becomes 0.
- The old server already updates the total in the same transaction as each point transaction (earned, bonus, revoked). The rewards port must keep that in one core function, the only writer of points (rule added to `MIGRATION.md`).
- Prisma returns `Decimal` objects for these columns, not numbers: the API converts them when rewards are ported.

### Tracker
- `MIGRATION.md`: Campaigns and Custom reports marked `deferred` (not migrating); admin core notes to skip the support-ticket routes and the inbound-email ticket code in `routes/resendWebhook.js`; `campaignScheduler` struck from the schedulers row.

## Ops, in order
1. Local dev DB: `pnpm --filter @laneta/db db:deploy` when ready. Branches that still have the old schema (`auth`, `onboarding`, `user-profile`) don't use these tables, so they keep working.
2. Before any shared or production database: confirm `laneta-server` no longer needs these tables.

## Calls made by Claude
- The migration was generated with `prisma migrate diff` (old schema → new) instead of `prisma migrate dev`, so the local dev DB, which may carry `add_user_phone_number` from other branches, was not touched.
- The schema was edited without `prisma format`, so the diff contains only deletions.
- The empty "Reports" and "Support Tickets" section headers were removed with their models.

## Implementation
- `packages/db/prisma/schema.prisma`: 249 lines removed, nothing added.
- `packages/db/prisma/migrations/20261203090000_remove_campaigns_reports_support/migration.sql`: new.
- `MIGRATION.md`, `docs/build-log/README.md`: updated.

## Verification
- Decimal migration on a temporary database with float data: transactions 0.1, 0.1, 0.1, 0.01, -0.1 became exact; a drifted total 5.123456 was recalculated to 0.21; a station at 0.30000000000000004 became 0.30; a price of 99.999 became 100.00. A total of 7 with no transactions became 0.00. Then no drift against the schema.
- `prisma validate`: valid.
- On a temporary database: all migrations applied from empty, and `prisma migrate diff` from the database to the schema printed an empty migration (no drift). The temporary database was dropped afterwards.
- `pnpm turbo lint test build --force`: 6/6 tasks green; db tests 2, api tests 3, with the test DB set up through the new migration.

## Open issues & follow-ups
- `Segment`'s code comment still describes copying into `Campaign`; update it when segments are ported.
- Before deploying to a database with real balances: list users whose stored total differs from their transactions, because the migration resets those totals.
- `amountToBet` to `Decimal` after #3 and #7 merge.
