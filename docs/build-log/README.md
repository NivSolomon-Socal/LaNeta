# Build log

How La Neta's monorepo was built, one step at a time. Each step has its own file with its specs (what it had to do and why) and implementation (what was built and how it was verified). Written by the `build-log` skill (`.claude/skills/build-log/`).

Status: ✅ merged · 🟡 PR open · 🔵 branch only · ⛔ closed, not merged · 🗑️ merged, later removed

| # | Date | Step | Status | PR | Summary |
|---|---|---|---|---|---|
| 1 | 2026-12-01 | [Monorepo scaffold](2026-12-01-nextjs-server.md) | ✅ merged | #1 | pnpm + Turborepo, `apps/api` (Next.js 16) with `/api/health`, CLAUDE.md working rules |
| 2 | 2026-12-01 | [Postgres + Prisma](2026-12-01-db.md) | ✅ merged | #2 | `@laneta/db`: Prisma 7, old schema + migrations unchanged, DB health check |
| 3 | 2026-12-01 | [Auth (Clerk)](2026-12-01-auth.md) | 🟡 PR open | #3 | `withAuth`/`withRole`/`withApiKey`, Clerk webhook, `GET /api/user/me`, `@laneta/core/users` |
| 4 | 2026-12-01 | [Auth load test](2026-12-01-auth-load-test.md) | ⛔ closed | #4 | k6 baseline for `/me` and the webhook; the approach continued in onboarding |
| 5 | 2026-12-01 | [Onboarding](2026-12-01-onboarding.md) | 🟡 PR open | #20 (replaces #5: merged by mistake, undone) | `POST /api/user/onboarding`, required E.164 phone number, atomic completion |
| 6 | 2026-12-01 | [Claude workflow](2026-12-01-claude-workflow.md) | 🟡 PR open | #6 | `/migrate`, `/next`, `/verify`, `/pr-check` skills, legacy-mapper agent, `MIGRATION.md` |
| 7 | 2026-12-01 | [User profile](2026-12-01-user-profile.md) | 🟡 PR open | #7 | Profile/tracking/alerts/subscription routes, robust sync on missed Clerk webhooks |
| 8 | 2026-12-02 | [Redis](2026-12-02-redis.md) | 🟡 PR open | #8 | `@laneta/redis`, rate limits on `/api/*`, Redis in health, fail-open |
| 9 | 2026-12-02 | [Sports](2026-12-02-sports.md) | 🟡 PR open | #10 (replaces closed #9) | `/api/sports/*` + `/api/top-events` via a vendor-agnostic provider layer |
| 10 | 2026-12-02 | [Merge flow](2026-12-02-merge-flow.md) | 🗑️ removed | #11, #12; removed in #13 | `pnpm merge-flow` → live `MERGE-FLOW.md` with the PR merge order and history; removed the same day as not relevant |
| 11 | 2026-12-02 | [Build log](2026-12-02-build-log.md) | ✅ merged | #14 | This log and the `build-log` skill |
| 12 | 2026-12-02 | [Approval rules](2026-12-02-approval-rules.md) | ✅ merged | #16 | Open PRs and merge (incl. `git merge` between branches) only after explicit approval; enforced with `ask` rules |
| 13 | 2026-12-02 | [Build log format](2026-12-02-build-log-format.md) | 🟡 PR open | #17 | Design-doc layout for new step files: why, goals / non-goals / anti-goals, approaches, design, ops, calls made by Claude |
| 14 | 2026-12-03 | [DB changes](2026-12-03-db-changes.md) | 🟡 PR open | #18 | Removes admin reports, support tickets (campaigns stay); user status (`DELETED`); exact decimals for points and price; real user foreign keys; case-insensitive unique email |
| 15 | 2026-12-06 | [User soft delete](2026-12-06-user-soft-delete.md) | 🟡 PR open | #21 | `user.deleted` keeps the row as `DELETED` with its details, deletes everything the user owns, resets onboarding |
