# Build log trigger: the build log is created automatically for each feature

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `build-log-trigger` |
| **PR** | [#23](https://github.com/NivSolomon-Socal/LaNeta/pull/23) → `main` |
| **Dates** | started 2026-12-06 · merged 2026-12-06 |
| **Last updated** | 2026-12-06 |
| **Last logged commit** | `35f769f` build-log-trigger: create the build log automatically when a feature has commits |
| **Depends on** | Build log changelog (#22) |

## Why
`/build-log` only ran when Claude remembered to run it. The only automatic part was a SessionStart reminder, so a feature built and committed within one session could end that session with no `docs/build-log/` file.

## Goals
1. When a feature branch has commits and no build-log file, the file is created before Claude finishes its turn.
2. When a feature branch has commits after the file's **Last logged commit**, the file is updated before Claude finishes its turn.
3. No trigger on `main`/`master`, on a branch with no commits of its own, or when the log is current.

## Anti-goals
- The hook must never loop: it blocks at most once in a row, and a log-only commit never counts as an unlogged change.
- The hook never changes files or git state itself; Claude does the work through `/build-log`.

## Design
- `.claude/hooks/build-log-check.sh [session|stop]`: one check, two outputs.
  - `session` (SessionStart): prints a reminder, as before.
  - `stop` (Stop): prints `{"decision":"block","reason":…}` so Claude continues, runs `/build-log`, and commits (and pushes) the entry. Exits quietly when the input has `stop_hook_active: true`.
- What counts as unlogged is unchanged: non-merge commits not on `origin/main` that touch anything outside `docs/build-log/`. Files in the older layout (no **Last logged commit** row) are still only checked for existence.
- `.claude/settings.json`: adds the `Stop` hook next to `SessionStart`.
- The hooks load when Claude Code is opened in `LaNeta/` (the project dir).

## Calls made by Claude
- Trigger at the end of each turn (Stop hook) rather than after every `git commit`, so a feature gets one entry per piece of work instead of one per small commit (2026-12-06).

## Changelog

### 2026-12-06: merged in #23
- **Why:** PR [#23](https://github.com/NivSolomon-Socal/LaNeta/pull/23) was merged into `main` (merge commit `940de70`, 2026-12-06 14:22 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-06: PR #23 opened
- **Why:** the user approved opening the PR. **Asked by:** the user.
- **Changed:** status 🔵 branch only → 🟡 PR open, base `main`.

### 2026-12-06: Stop hook creates/updates the build log
- **Why:** the build log should be created after each feature is built, without relying on memory. **Asked by:** the user.
- **Changed:** before, only a SessionStart reminder; after, Claude can't end a turn on a feature branch with unlogged commits until `/build-log` has run and the entry is committed.
- **Commits:** `35f769f` build-log-trigger: create the build log automatically when a feature has commits
- **Files:** `.claude/hooks/build-log-check.sh` (modes `session`/`stop`), `.claude/settings.json` (Stop hook), `CLAUDE.md` and `.claude/skills/build-log/SKILL.md` (describe the trigger).
- **Tests:** no code tests (hook script only); see Verification.
- **Checked:** the script against real branches in throwaway worktrees/clones, below.

## Implementation
| Path | Role |
|---|---|
| `.claude/hooks/build-log-check.sh` | The check; `session` prints a reminder, `stop` blocks the turn with a reason |
| `.claude/settings.json` | Runs it at SessionStart and Stop |

- `35f769f` 2026-12-06 build-log-trigger: create the build log automatically when a feature has commits
- `0311186` 2026-12-06 build-log-trigger: build log

## Verification
Run on 2026-12-06 in throwaway worktrees/clones of real branches:
1. Branch with no commits of its own → nothing.
2. New branch with 1 commit and no file → block, reason names the missing `*-<branch>.md` (valid JSON).
3. Same with `stop_hook_active: true` → nothing (no loop).
4. Same in `session` mode → reminder text.
5. `onboarding` with its log current → nothing.
6. `onboarding` + 1 new code commit → block, "1 commit(s) after eaa8489".
7. That commit logged, log-only commit on top → nothing.
