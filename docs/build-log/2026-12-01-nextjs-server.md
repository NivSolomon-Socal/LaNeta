# Monorepo scaffold + Next.js api app

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `nextjs-server` |
| **PR** | [#1](https://github.com/NivSolomon-Socal/LaNeta/pull/1) → `main` |
| **Dates** | started 2026-12-01 · merged 2026-12-01 |
| **Depends on** | nothing (first step) |

## Goal
Lay the foundation for migrating La Neta's 4 old repos into one pnpm + Turborepo monorepo: the workspace, the first app (`apps/api`), and the working rules for every later step.

## Specs
- pnpm workspace covering `apps/*` and `packages/*`; Turborepo tasks `dev`, `build`, `lint`, `test`; a shared `tsconfig.base.json`.
- `apps/api`: Next.js App Router app on port 4000 exposing `GET /api/health` → `200 {"status":"ok", ...}`.
- Working rules in `CLAUDE.md`: plan first and wait for approval, one branch per functionality (no `feat/` prefix), ask before opening PRs, never merge.
- Claude Code must ask before creating PRs (`.claude/settings.json`).
- Decision recorded in the brief: no SMTP/Nodemailer in new code; errors go to Sentry, email goes through Resend.

## Implementation
- Root: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.gitignore`. pnpm 10.
- `apps/api`: Next.js 16.4.6, TypeScript 6.0.3, health route + Vitest unit tests.
- `CLAUDE.md`: project goal, stack, target layout table, decisions, "How we work".
- Commits:
  - `cf88fd3` feat(api): scaffold pnpm/Turbo monorepo with Next.js api app
  - `6042d28` docs: add CLAUDE.md with plan-first approval rule
  - `685651e` docs: add project brief to CLAUDE.md; PR commands need approval
  - `2d828e9` chore: remove leftovers from the api scaffold

## Verification
- `pnpm lint` (tsc) ✅ · `pnpm test` 2/2 ✅ · `pnpm build` ✅
- `pnpm dev` + `curl localhost:4000/api/health` → 200 ✅

## Open issues & follow-ups
None. `db` was built next.
