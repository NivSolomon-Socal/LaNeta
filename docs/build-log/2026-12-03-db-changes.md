# DB changes: remove campaigns, admin reports and support tickets

| | |
|---|---|
| **Status** | 🔵 branch only |
| **Branch** | `db-changes` |
| **PR** | none yet |
| **Dates** | started 2026-12-03 |
| **Depends on** | Postgres + Prisma (#2) |

## Why
The schema was copied unchanged from `laneta-server`, including features the monorepo won't migrate. Campaigns, admin reports and support tickets are out (decided by the user), so their tables are removed instead of being carried forward.

## Goals
1. Remove the campaign, admin-report and support-ticket models and enums from the schema.
2. Remove every reference to them from the models that stay (`User`, `EmailLog`).
3. Keep the migration history valid from an empty database, with no drift against the schema.

## Non-goals
- `Segment` and `AudienceType` stay (decided by the user), even though campaigns were their main use.
- `CommentReport` stays: it is a user reporting a comment, not an admin report.
- The other schema findings from the review (Float money/points, missing foreign keys, redundant indexes) come later.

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
- `prisma validate`: valid.
- On a temporary database: all migrations applied from empty, and `prisma migrate diff` from the database to the schema printed an empty migration (no drift). The temporary database was dropped afterwards.
- `pnpm turbo lint test build --force`: 6/6 tasks green; db tests 2, api tests 3, with the test DB set up through the new migration.

## Open issues & follow-ups
- `Segment`'s code comment still describes copying into `Campaign`; update it when segments are ported.
