# Claude workflow: migration skills, legacy-mapper agent, `MIGRATION.md`

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `claude-workflow` |
| **PR** | [#6](https://github.com/NivSolomon-Socal/LaNeta/pull/6) → `main` |
| **Dates** | started 2026-12-01 |
| **Depends on** | Monorepo scaffold (#1) |

## Goal
Turn the migration process into repeatable tooling, so each functionality is moved the same way: mapped, planned, approved, built, verified and tracked. No app code changes.

## Specs
- Skills in `.claude/skills/`:
  - `/migrate <functionality>`: map → plan → approval → branch from `main` → build with tests → verify → pr-check → push → tracker update → ask before PR.
  - `/next`: picks the next functionality from `MIGRATION.md`, only among rows whose dependencies are merged.
  - `/verify`: install, prisma generate, type-check, tests, build, with a pass/fail table.
  - `/pr-check`: leftover scan plus a dependency check. `update` merges the latest `main` into the branch.
  - `/api-checks`: Postman collection and k6 load test, only when invoked.
  - `/manual-test`: ngrok, Clerk token, curl examples.
- `.claude/agents/legacy-mapper.md`: read-only parity map of the old repos.
- `MIGRATION.md`: status tracker (`todo` / `branch` / `pr` / `merged` / `deferred`) for every old route group, scheduler and app.
- New rules in `CLAUDE.md`:
  - Unit tests run after every merge.
  - **Independent PRs only** (decided 2026-12-02): branch from an up-to-date `main`, never stack on unmerged work, every PR targets `main`, and run the dependency check before a PR.

## Implementation
- 9 files: 6 skills, 1 agent, `MIGRATION.md`, `CLAUDE.md`.
- Commits:
  - `f45179e` claude-workflow: project skills, legacy-mapper agent and MIGRATION.md tracker
  - `89d5b51` claude-workflow: MIGRATION.md - user-profile is PR #7, claude-workflow is PR #6
  - `518bcf4` claude-workflow: independent PRs into main, dependency check before a PR

## Verification
YAML frontmatter of every skill and the agent parses. The skills load once the branch is checked out or merged.

## Open issues & follow-ups
- Until this merges, the skills exist only on this branch (worktree `../LaNeta-claude-workflow`).
- `MIGRATION.md` rows for #1–#3 and #5 still say "on <branch>" (stacked). Update them after merge.
- Once merged, `/migrate` should call `/build-log` in its finish phase.
