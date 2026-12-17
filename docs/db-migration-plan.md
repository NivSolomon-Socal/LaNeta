# Plan: copy the Railway production Postgres into local LaNeta

Status: proposed, waiting for approval. Based on read-only checks of the production database on 2026-12-16. Nothing has been written to Railway or to the local Postgres yet.

## Goal

Copy the current production database (Railway service `Postgres-Gn7n`, used by laneta-server) into a local Postgres database. Then upgrade it to the monorepo schema (`packages/db`), so the new apps can run against real data.

This does **not** move production. Production stays on Railway with laneta-server. See [Later: production cutover](#later-production-cutover).

## Production database today (checked 2026-12-16)

| | |
|---|---|
| Server | PostgreSQL 18.7 (`ghcr.io/railwayapp-templates/postgres-ssl:18`), database `railway` |
| Size | 12 MB |
| Extensions | `plpgsql` only (`citext` is created by a migration) |
| Migrations applied | **15**, the latest being `20260426120000_add_custom_report_type`. None failed or were rolled back. All 15 checksums match `packages/db/prisma/migrations` exactly |
| Schema drift | None found: 27 tables and 20 enums, matching what those 15 migrations create |
| Open connections | Only the check session itself (laneta-server had no open connection at that moment) |

### Row counts (exact)

| Table | Rows | | Table | Rows |
|---|---:|---|---|---:|
| `User` | 263 (259 `user`, 4 `superadmin`; 1 banned) | | `PointTransaction` | 18 |
| `UserPreferences` | 263 (9 with `amountToBet` = 0) | | `UserPoints` | 13 |
| `EmailLog` | 1,118 | | `RewardTask` | 8 |
| `AuditLog` | 120 | | `SocialFollowClaim` | 6 |
| `OddsSnapshot` | 144 | | `RewardStation` | 5 |
| `BannedWord` | 111 | | `Subscription` | 2 |
| `ReferralCode` | 35 | | `Comment` | 2 |
| `DailyStats` | 256 | | `WatchlistItem` | 1 |
| `SupportMessage` | 55 | | `TremendousOrder` | 0 |
| `SupportTicket` | 42 | | `Campaign`, `CampaignRecipient`, `CommentBan`, `CommentLike`, `CommentReport`, `EmailTemplate`, `UserStation` | 0 |
| `Report` | 3 | | | |

### Data checks

| Check | Result |
|---|---|
| Emails that differ only in case (would stop `20261203140000`) | 0 |
| Users with no email | 0 |
| `TremendousOrder` rows with a missing user or admin (would stop `20261203140000`) | 0 (the table is empty) |
| `UserPoints.totalPoints` different from the sum of the user's transactions | 0 |
| Points or prices with more than 2 decimals (would be rounded) | 0 |

Nothing in production would stop the migrations, and no data needs fixing first.

## Migrations that will run on the copy: 20

Production has 15 of laneta-server's 23 migrations: it is 8 behind (they were never deployed), and the monorepo adds 12 more. `prisma migrate deploy` applies all 20 in order.

### The 8 laneta-server migrations never deployed

All additive: new tables, columns, enum values and indexes. No existing data changes.

| Migration | Adds |
|---|---|
| `20260427120000_add_tremendous_creating_status` | Enum value |
| `20260427150000_add_upload_post_task` | `RewardTask.rules`, table `UserPostSubmission` |
| `20260428000000_add_tremendous_webhook_event` | Table `TremendousWebhookEvent` |
| `20260428120000_add_tremendous_admin_notes_and_override` | 4 nullable `TremendousOrder` columns |
| `20260428200000_add_rewards_program_and_campaign_scheduling` | `Campaign.scheduledFor` and related |
| `20260429000000_add_campaign_steps` | Table `CampaignStep` |
| `20260429120000_add_segments` | Table `Segment` |
| `20260518133354_add_telegram_bot_schema` | Telegram tables (`TelegramUser` and others) |

### The 12 monorepo migrations, with their effect on this data

| Migration | Effect on this data |
|---|---|
| `20260922090000_add_user_clickid_index` | Index only |
| `20261203090000_remove_reports_support` | **Deletes** 3 `Report`, 42 `SupportTicket` and 55 `SupportMessage` rows (drops the tables) |
| `20261203120000_add_user_status` | All 263 users become `ACTIVE` |
| `20261203130000_points_and_price_to_decimal` | Converts points and prices to decimals. No value changes: none have more than 2 decimals, and the 13 totals already match their transactions |
| `20261203140000_user_links_and_citext_email` | `User.email` becomes `citext`; adds foreign keys. Clears no links (`TremendousOrder` is empty and `TelegramUser` is new) |
| `20261203150000_email_unique_for_active_users` | Email unique among active users only |
| `20261203160000_add_user_phone_number` | New column, empty for all users |
| `20261206120000_amount_to_bet_default_100` | Default only; the 9 users with 0 keep 0 |
| `20261209120000_remove_daily_stats` | **Deletes** 256 `DailyStats` rows (drops `DailyStats` and `TelegramDailyStats`) |
| `20261210100000_remove_email_log_recipient` | **Deletes** the recipient address on all 1,118 `EmailLog` rows; every row keeps its `userId` |
| `20261213120000_retire_banned_words` | Turns off 12 of the 111 banned words |
| `20261214120000_email_log_user_created_at_index` | Index only |

Not included: migrations that exist only on unmerged branches. `campaign` has 1 (`20261214130000_campaign_recipient_unique_per_step`) and `revert-rewards-points-core` has 3. Each applies when its branch merges into `main`.

## Access

Railway Postgres service `Postgres-Gn7n` → **Variables** → `DATABASE_PUBLIC_URL` (host `*.proxy.rlwy.net`). The service's console can show it with `echo $DATABASE_PUBLIC_URL`; the CLI with `railway variables --service Postgres-Gn7n --kv`. Load it without saving it anywhere:

```sh
read -rs RAILWAY_DB_URL && export RAILWAY_DB_URL   # paste, Enter
```

Append `?sslmode=require` if SSL errors appear. The password was pasted in chat on 2026-12-16: **reset it** (service → **Database** tab) and use the new URL.

## Steps

### 1. Pre-flight checks (done 2026-12-16; repeat right before the dump)

All checks passed (see [Data checks](#data-checks)). Repeat them right before step 2, because laneta-server keeps writing:

```sql
SELECT lower(email), count(*) FROM "User" GROUP BY 1 HAVING count(*) > 1;            -- expect 0 rows
SELECT o.id FROM "TremendousOrder" o
WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = o."userId")
   OR NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = o."createdByAdminId");          -- expect 0 rows
```

Save exact row counts as the baseline for step 6:

```sh
mkdir -p ~/laneta-backups
psql "$RAILWAY_DB_URL" -XAt -c "select string_agg(format('select %L t, count(*) c from %I', relname, relname), ' union all ') from pg_stat_user_tables" \
  | psql "$RAILWAY_DB_URL" -X -f - > ~/laneta-backups/baseline-counts-$(date +%F).txt
```

### 2. Dump production (read-only on Railway)

```sh
pg_dump -Fc --no-owner --no-acl "$RAILWAY_DB_URL" -f ~/laneta-backups/railway-$(date +%F).dump
```

About 12 MB. Keep it outside the repo: it contains personal data.

### 3. Restore into a separate local database

```sh
createdb laneta_prod_copy
pg_restore --no-owner --no-acl -d laneta_prod_copy ~/laneta-backups/railway-$(date +%F).dump
```

`laneta_dev` is left untouched. The local client and server are Postgres 19 and production is 18, so restoring a newer-version copy is supported.

### 4. (Optional) Anonymize

If production personal data (263 users' emails, names, phone numbers) shouldn't stay on a laptop, overwrite those fields with fake values. Do this before any app sends email or Telegram messages from this database.

### 5. Upgrade the schema and seed

```sh
cd LaNeta
export DATABASE_URL=postgresql://$USER@localhost:5432/laneta_prod_copy
pnpm --filter @laneta/db exec prisma migrate status   # expect 20 pending
pnpm --filter @laneta/db db:deploy                    # applies the 20
pnpm --filter @laneta/db db:seed                      # banned words + subscriptions
```

### 6. Verify

- `prisma migrate status`: database up to date, 35 migrations applied.
- Row counts match the baseline, except for the dropped tables (`Report`, `SupportTicket`, `SupportMessage`, `DailyStats`). Expected right after `db:deploy`, before the seed: `User` 263, `UserPreferences` 263, `EmailLog` 1,118, `PointTransaction` 18, `UserPoints` 13, `BannedWord` 111 (12 inactive).
- The seed adds banned words and subscriptions; recheck those two tables after it.
- Points are consistent:

  ```sql
  SELECT count(*) FROM "UserPoints" up
  WHERE up."totalPoints" <> COALESCE((SELECT sum(points) FROM "PointTransaction" pt WHERE pt."userId" = up."userId"), 0);
  -- expect 0
  ```

- `SELECT count(*) FROM "User" WHERE status = 'ACTIVE'` returns 263.
- `apps/api` and `apps/admin` start with `DATABASE_URL` pointing at `laneta_prod_copy`. `GET /api/user/me` and the admin users list return real users.

### 7. Use it

To work against the copy, point `DATABASE_URL` in the app `.env` files at `laneta_prod_copy`. Tests keep using `laneta_test` (`TEST_DATABASE_URL`).

## Rollback

Nothing on Railway changes. To start over:

```sh
dropdb laneta_prod_copy
```

Then repeat from step 3 with the same dump.

## Later: production cutover

This is a separate plan, for when the new apps are deployed on Railway. The same steps run against a new Railway Postgres for the new system, with these additions:

- a write freeze on laneta-server during the dump (the new migrations change column types and drop tables the old code still uses)
- a Railway backup of `Postgres-Gn7n` taken before the dump
- the cutover notes from `MIGRATION.md`, such as stopping laneta-server's `comment-moderation` worker so jobs don't run twice
## Decisions

- **Support tickets, reports and daily stats are removed without an export** (user, 2026-12-16). The migrations drop the 42 support tickets, 55 support messages, 3 reports and 256 daily stats rows, in the local copy and at the cutover. The only copy left is the Railway backup taken before the cutover.

## Notes

- Production has 15 of laneta-server's 23 migrations: the last 8 (payout webhook events, post submissions, campaign steps, segments, Telegram tables) were never deployed. This doesn't change the plan: `prisma migrate deploy` applies them with the rest, and they only add empty tables and columns. The one thing it means is that production has no data for those features (no Telegram users, segments or campaign steps), so there is nothing of theirs to carry over.

## Open questions

1. Anonymize the local copy (step 4)?
