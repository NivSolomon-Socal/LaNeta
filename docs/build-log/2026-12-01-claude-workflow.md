# Claude workflow: migration skills, legacy-mapper agent, `MIGRATION.md`

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `claude-workflow` |
| **PR** | [#6](https://github.com/NivSolomon-Socal/LaNeta/pull/6) → `main` |
| **Dates** | started 2026-12-01 · merged 2026-12-02 (14:36 UTC, merge commit `153108a`) |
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
  - `/migrate` runs `/build-log` in its finish phase, so each functionality ships with its build-log file (added 2026-12-02).
  - `/verify`, after a merge into `main`: once the suite is green, it marks the step merged in `MIGRATION.md` and in the build log (entry + index row).
- `.claude/hooks/build-log-check.sh`, a SessionStart hook in `.claude/settings.json`: warns when the current branch has commits not on `main` but no `docs/build-log/*-<branch>.md`. It is read-only, prints nothing when all is well, and always exits 0.
- `.claude/agents/legacy-mapper.md`: read-only parity map of the old repos.
- `MIGRATION.md`: status tracker (`todo` / `branch` / `pr` / `merged` / `deferred`) for every old route group, scheduler and app.
- New rules in `CLAUDE.md`:
  - Unit tests run after every merge.
  - Each step is documented with `/build-log` before its PR.
  - **Independent PRs only** (decided 2026-12-02): branch from an up-to-date `main`, never stack on unmerged work, every PR targets `main`, and run the dependency check before a PR.

## Implementation
- 9 files: 6 skills, 1 agent, `MIGRATION.md`, `CLAUDE.md`.
- Commits:
  - `f45179e` claude-workflow: project skills, legacy-mapper agent and MIGRATION.md tracker
  - `89d5b51` claude-workflow: MIGRATION.md - user-profile is PR #7, claude-workflow is PR #6
  - `518bcf4` claude-workflow: independent PRs into main, dependency check before a PR
  - `b82f6b0` merge of `main` (brings in #2, #11–#14). The CLAUDE.md conflict with #14 was resolved by keeping this branch's wording and adding the `/build-log` step
  - `88d6e67` claude-workflow: /migrate runs /build-log before the PR
  - `74a1915` claude-workflow: MIGRATION.md - current PR states (#1, #2, #14 merged; #8, #10 added)
  - `998abfb` claude-workflow: /verify updates the build log after a merge; build-log SessionStart hook

## Verification
YAML frontmatter of every skill and the agent parses, rechecked after the `/migrate` and `/verify` changes.
- Hook tested in 4 cases:
  - a branch with commits and no entry: prints the warning
  - a branch that has its entry: silent
  - `main`: silent
  - outside a repo: silent
  - exit code 0 in every case
- `main` full suite green on 2026-12-02 (lint, tests 5/5, build) before marking #1 and #2 merged in `MIGRATION.md`. The skills load once the branch is checked out or merged.

## Open issues & follow-ups
- Until this merges, the skills exist only on this branch (worktree `../LaNeta-claude-workflow`).
- `MIGRATION.md` rows for #1–#3 and #5 still say "on <branch>" (stacked). Update them after merge.
