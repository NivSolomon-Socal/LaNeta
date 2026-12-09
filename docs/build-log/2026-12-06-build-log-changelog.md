# Build log changelog: step files that track every change

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `build-log-changelog` |
| **PR** | [#22](https://github.com/NivSolomon-Socal/LaNeta/pull/22) → `main` |
| **Dates** | started 2026-12-06 · merged 2026-12-06 |
| **Last updated** | 2026-12-06 |
| **Last logged commit** | `5e07332` build-log-changelog: step files track every change; /build-log sync; hook flags unlogged commits |
| **Depends on** | Build log (#14), Build log format (#17) |

## Why
Step files recorded a step well when it was first written, but not what happened afterwards:
- **Later changes were buried.** In `2026-12-01-auth.md`, about 10 later changes (review fixes, `CLERK_JWT_KEY`, the Postman collection) were long dated paragraphs under "Open issues". Specs still described the first version, so learning how auth works today meant replaying them.
- **Commit lists were incomplete.** Auth listed 3 of its more than 15 commits; Redis listed 2 of 3, without hashes.
- **Statuses went stale.** On `main` the index showed #3 and #17 as open after both had merged, because a row was only fixed when its own branch was touched.
- **No project-wide view.** Nothing showed what happened to the project in order, including that #5 was merged and then removed from `main` by a force-push.

## Goals
1. Every change to a step gets a dated Changelog entry: what changed, why, who asked, commits, files, tests, how it was checked.
2. A step file's design sections describe the code as it is now.
3. Implementation lists every commit of the step, with its hash.
4. One command refreshes every step's status and a timeline of the whole project.
5. A session on a branch is warned when the branch has commits its entry doesn't record.

## Non-goals
- Converting existing step files to the new layout (decided by the user). They keep their layout; when one is next updated on its branch, its new changes go in a `## Changelog` section at its end.
- Updating files of open steps from this branch: each one is updated on its own branch, so there are no conflicts.

## Anti-goals
- A feature branch never edits other steps' rows or files (only `/build-log sync` does).
- The hook never blocks and never changes anything: it prints a reminder and exits 0.

## Design
### Step file
- The status table gains **Last updated**, **Last logged commit** (the latest commit that changed anything outside `docs/build-log/`) and **Tests**.
- A **Changelog** section (required, newest first), with one entry per change rather than per commit. Each entry has Why / Asked by, Changed (before → after), Commits, Files, Tests (before → after) and Checked.
- **Implementation** (required) has a file table plus every commit from `git log --no-merges <base>..HEAD`, with merges of `main` marked.
- **Verification** holds the current state; **Open issues** only what is still open. Resolved items move to the Changelog entry that resolved them.
- New status ↩️: reverted or removed from `main`.

### `/build-log sync`
- Reads every PR from `gh`, `main`'s first-parent history, and force-pushes from GitHub's activity API. For each PR that `gh` calls merged, it checks the merge commit is still on `main`.
- Refreshes every index row (Status, PR, Last updated). Updates status tables of merged or closed steps only.
- Rebuilds the `## Timeline` section of the index: one row per merge, close, revert, force-push or direct commit.

### Hook (`.claude/hooks/build-log-check.sh`)
- As before: warns when the branch has commits but no entry.
- New: reads the entry's **Last logged commit** and counts commits after it that aren't on `main` and touch something outside `docs/build-log/`; warns if there are any. It also warns if that commit isn't in the branch's history (after a rebase). Files without the row are skipped.

## Calls made by Claude
- Changelog entries are grouped per change, not per commit (2026-12-06).
- **Last logged commit** ignores commits that only touch `docs/build-log/`, since the log commit can't name its own hash (2026-12-06).
- Older-layout files get a `## Changelog` section at their end when they are next updated on their own branch; `sync` changes only their status table (2026-12-06).
- In this first sync, **Last updated** for merged steps is the merge date, and for open steps the latest commit on their branch (2026-12-06).
- DB changes (#18) was planned as squash and merge, but GitHub shows a merge commit (`6469005`, two parents); its status table now says both (2026-12-06).

## Changelog

### 2026-12-06: merged in #22
- **Why:** PR [#22](https://github.com/NivSolomon-Socal/LaNeta/pull/22) was merged into `main` (merge commit `ea29193`, 2026-12-06 14:00 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-06: first version and first sync
- **Why:** the user asked for more informative build-log files that track every change in the project, and for the skill to be updated. **Asked by:** the user.
- **Changed:**
  - Skill: the new step-file template, a re-run after every change, and the `sync` mode.
  - Hook: also flags unlogged commits.
  - First `sync`:
    - Auth (#3), Claude workflow (#6), Build log format (#17) and DB changes (#18) are now ✅ merged in their status tables and in the index.
    - Onboarding's row now shows #20 open, after #5 was merged and then removed from `main` by a force-push (16:12 UTC, `2cf1b46` → `33d2985`).
    - User soft delete (#21) added.
    - New Last updated column and Timeline.
- **Commits:**
  - `5e07332` build-log-changelog: step files track every change; /build-log sync; hook flags unlogged commits
  - `ba7f1ff` build-log-changelog: first /build-log sync - statuses from gh, Last updated column, timeline
- **Files:** `.claude/skills/build-log/SKILL.md`, `.claude/hooks/build-log-check.sh`, `.claude/skills/migrate/SKILL.md` (run `/build-log` after later changes), `CLAUDE.md` (skills table), `docs/build-log/README.md`, status tables of the 4 merged steps.
- **Tests:** no code tests (docs and a shell hook).
- **Checked:** the skill's front matter has valid YAML values. The hook was run on each of its cases (see Verification). Every PR number, status and date in the index and timeline was checked against `gh pr list`/`gh pr view`, `git log --first-parent origin/main` and GitHub's activity API.

## Implementation
| Path | Role |
|---|---|
| `.claude/skills/build-log/SKILL.md` | Template, modes (`[step]`, `sync`, `retro`) and writing rules |
| `.claude/hooks/build-log-check.sh` | SessionStart reminder: missing entry, or commits after Last logged commit |
| `docs/build-log/README.md` | Index with Last updated, and the Timeline |

- Commits:
  - `5e07332` 2026-12-06 build-log-changelog: step files track every change; /build-log sync; hook flags unlogged commits
  - `ba7f1ff` 2026-12-06 build-log-changelog: first /build-log sync - statuses from gh, Last updated column, timeline

## Verification
The hook, run on each case:

| Case | Result |
|---|---|
| On `main` | silent |
| Branch with commits and no entry | "no … entry" warning |
| Entry up to date (only `docs/build-log/` commits after Last logged commit) | silent |
| A code commit after Last logged commit | "1 commit(s) after … doesn't record yet" |
| Last logged commit not in the branch's history | "isn't in this branch's history" warning |
| Older-layout entry (no Last logged commit row) | silent |

## Open issues & follow-ups
- Open steps (redis, sports, onboarding, user-profile, user soft delete) move to the new format only for their new changes, the next time `/build-log` runs on their branch.
- The hook runs at session start only, so a change made mid-session is caught at the next session (or by running `/build-log` as `/migrate` now says).
