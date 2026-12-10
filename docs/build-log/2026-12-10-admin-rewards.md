# Admin rewards: audit trail for the 25 admin rewards routes

| | |
|---|---|
| **Status** | 🔵 branch only |
| **Branch** | `admin-rewards` (from `main` at `ef7f8c3`) |
| **PR** | none yet |
| **Dates** | started 2026-12-10 |
| **Last updated** | 2026-12-10 |
| **Tests** | db 2, redis 38, core 714, api 440 (2026-12-10) |
| **Depends on** | admin core `recordAdminAction` (#33), rewards admin routes (#32), Tremendous admin routes (#62): all merged into `main` on 2026-12-10 |

## Why
`routes/adminRewards.js` has 25 routes. All 25 were already ported, in two PRs written before admin core existed: 14 in #32 (tasks, stations, claims list, social claims, post submissions, bonus, stats, users) and 11 Tremendous routes in #62. Both left the audit trail open: #32 wrote its entries through a no-op hook, #62 wrote none. laneta-server audited every write, so those admin actions left no trace in the audit log.

## What we verified (2026-12-10)
- The 25 old routes map one to one onto the files in `apps/api/app/api/admin/rewards/` (tasks 2, stations 4, claims 8, stuck orders 1, webhook events 2, balance 1, social claims 2, post submissions 2, bonus 1, stats 1, users 1).
- The old audit action names and details (`routes/adminRewards.js`: `rewards.task.update`, `rewards.station.*`, `rewards.claim.approve_claim|approve_send|reject|notes_update|manual_delivered|resync`, `rewards.webhook.replay`, `rewards.social_claim.<status>`, `rewards.post_submission.<status>`, `rewards.bonus`).

## Goals
1. Every write route records its `AuditLog` row with laneta-server's action name and details, the admin's id and the client IP.
2. For database-only writes, the row and the change commit together.
3. Tremendous routes count their 10 a minute in the shared `admin:<id>` bucket, like every other admin action.

## Non-goals
- The admin and player socket events (`rewards:post_submission_reviewed`, claim events): `apps/worker` (#34).
- The stuck-order cron job.

## Anti-goals
- An audit write failing after a payout went through must not turn the response into an error (the money can't be rolled back).
- An audit row for a call that was refused (400, 404, 502): none is written.

## Design
- `rewardsAudit(req, admin)` in `apps/api/lib/rewards-admin.ts` is now `(tx, action) => recordAdminAction(tx, { adminId, ipAddress: auditIp(req) }, action)`. The 14 routes in #32 already passed the hook to core, where it runs inside the write's transaction, so no core change was needed.
- `adminRoute` in `apps/api/lib/tremendous-admin.ts` gives each handler an `audit(action)`; the 7 routes that change something call it after the Tremendous or database step succeeded. A failing write is logged, never thrown. Rate limit key: `adminRateLimitKey(adminId)` (was `user:<id>`, the bucket of the admin's own `PATCH /api/user/me`).
- `recordAdminAction`, `AdminAction` exported from `@laneta/core/admin`.

### Changes from laneta-server
- Audit rows for the Tremendous actions are written after the step, not in a transaction with it (laneta-server wrote them fire-and-forget afterwards too).
- `rewards.claim.notes_update` stores the length of the notes, not the text (as before).

## Changelog
### 2026-12-10: audit rows for the admin rewards routes
- **Why:** finish the admin rewards feature on top of #33, #32 and #62. **Asked by:** the user ("plan admin-rewards", "go ahead").
- **Changed:** see Design. The three PRs were merged into `main` first (merge commits, with `main` merged into #32 and #62 beforehand; conflicts only in docs and `package.json` exports, resolved by keeping both sides).
- **Files:** `apps/api/lib/rewards-admin.ts`, `apps/api/lib/tremendous-admin.ts`, the 7 Tremendous claim and replay routes, `packages/core/src/admin/index.ts`, `apps/api/app/api/admin/rewards/audit.test.ts`, `MIGRATION.md`, architecture doc.
- **Tests:** api 432 → 440 (8 new: rows with admin and IP, refused calls write none, failing audit write doesn't undo a payout, shared bucket). `pnpm lint`, `pnpm test`, `pnpm build` ✅.
