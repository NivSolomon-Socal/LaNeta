# Remove daily stats: drop `DailyStats` and `TelegramDailyStats`

| | |
|---|---|
| **Status** | 🟡 draft PR (hold: database question) |
| **Branch** | `remove-daily-stats` |
| **PR** | [#60](https://github.com/NivSolomon-Socal/LaNeta/pull/60) → `main` (draft until the database question is answered) |
| **Dates** | started 2026-12-09 |
| **Last updated** | 2026-12-09 |
| **Last logged commit** | `b148dd6` remove-daily-stats: architecture - models, migration and legacy notes |
| **Tests** | db 2, redis 38, core 276, api 254 (2026-12-09) |
| **Depends on** | nothing. Pairs with `admin-core` (#33), which removes the only reader (`GET /api/admin/stats/trends`) |

## Why
The user removed the daily stats snapshots from the new system. Two tables were left in the schema with nothing to fill them: `DailyStats` (laneta-server's `dailyStatsSnapshot` job, 23:55 every day, read by the admin trends page) and `TelegramDailyStats` (in the schema, but never written or read by any code, old or new).

## What we verified (2026-12-09)
- Every branch was searched for `DailyStats` / `TelegramDailyStats`. The only code using either was `getStatsTrends` and `GET /api/admin/stats/trends` on `admin-core` (#33), removed there in the same change.
- `laneta-server` and its Telegram bot: `TelegramDailyStats` appears in no `.js`/`.ts` file.
- The migration ran on the test database (`migrate deploy` in the test setup); both tables are gone, and `prisma migrate diff` from that database to the new schema shows no difference for them.

## Goals
1. No `DailyStats` or `TelegramDailyStats` in the schema, the database or the docs of the new system.
2. Nothing that compiles today stops compiling (the trends route goes first, on #33).

## Anti-goals
- Breaking the old server while it still runs: see Ops.

## Design
- `schema.prisma`: both models removed (32 models, 25 enums).
- Migration `20261209120000_remove_daily_stats`: `DROP TABLE "DailyStats"`, `DROP TABLE "TelegramDailyStats"`. Their rows are deleted. Earlier migrations are unchanged.
- Docs: `MIGRATION.md` (Schedulers row), `current-architecture.md` (models, counts, migration row, "deliberately removed" row), `legacy-architecture.md` (both tables and the job marked "not migrated: removed").

## Ops, in order
1. **Find out whether the new database is `laneta-server`'s production database.** The user doesn't know yet (2026-12-09).
2. If it is shared: don't merge or deploy this while `laneta-server` runs. The drop would make its nightly `dailyStatsSnapshot` fail and break the old admin trends page. Merge it when the old server is retired (or its job is turned off).
3. If it's a separate database: merge whenever; `prisma migrate deploy` drops the tables.

## Calls made by Claude
- Hand-written migration (no `prisma migrate dev`, which would also apply it to the local dev database) (2026-12-09).
- Its own branch from `main`, opened as a draft PR until the database question is answered (plan approved by the user, 2026-12-09).
- `legacy-architecture.md` keeps the old tables, marked as not migrated (user agreed, 2026-12-09).

## Changelog
### 2026-12-09: draft PR #60
- Opened as a draft, with the hold notice at the top. **Asked by:** the user.

### 2026-12-09: drop both daily stats tables
- **Why:** the user removed daily stats from the new system and asked to remove every leftover. **Asked by:** the user.
- **Changed:** 34 → 32 models; migration `20261209120000_remove_daily_stats` added; docs updated as in Design.
- **Commits:** `da70fbb` remove-daily-stats: drop DailyStats and TelegramDailyStats; `b148dd6` remove-daily-stats: architecture - models, migration and legacy notes
- **Files:** `packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/20261209120000_remove_daily_stats/migration.sql`, `MIGRATION.md`, `docs/architecture/current-architecture.md`, `docs/architecture/legacy-architecture.md`.
- **Tests:** unchanged (db 2, redis 38, core 276, api 254); none used either model.
- **Checked:** `prisma validate`, `pnpm install --frozen-lockfile`, `db:generate`, `pnpm lint`, `pnpm test`, `pnpm build` ✅; the test database migrated and both tables gone.

## Implementation
| Path | Role |
|---|---|
| `packages/db/prisma/schema.prisma` | Models removed |
| `packages/db/prisma/migrations/20261209120000_remove_daily_stats/migration.sql` | Drops the tables |
- Commits, oldest first:
  - `da70fbb` 2026-12-09 remove-daily-stats: drop DailyStats and TelegramDailyStats
  - `b148dd6` 2026-12-09 remove-daily-stats: architecture - models, migration and legacy notes

## Open issues & follow-ups
- The database question (Ops 1); the PR stays a draft until it's answered.
- When the admin app is ported: drop its trends chart.
