# Architecture docs: target and current architecture in git, kept current after each feature

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `architecture-docs` |
| **PR** | [#25](https://github.com/NivSolomon-Socal/LaNeta/pull/25) → `main` |
| **Dates** | started 2026-12-06 · merged 2026-12-06 |
| **Last updated** | 2026-12-06 |
| **Last logged commit** | `08687a8` architecture-docs: architecture docs in docs/architecture and the /architecture skill |
| **Depends on** | none (independent of every open PR) |

## Why
The target architecture lived only in a claude.ai diagram, and the Markdown docs describing it and the current code were never committed: nobody could read them on GitHub, and the current-architecture doc was already out of date (it listed merged work as open branches).

## Goals
1. The target architecture, matching the diagram, in git and readable on GitHub.
2. A current-architecture doc that matches the code, updated after each feature without relying on memory.
3. Both in `docs/architecture/`, not gitignored.

## Non-goals
- Changing the target diagram itself.
- Describing other open branches' work in the main sections of the current doc.

## Anti-goals
- The hook must never loop or change files; Claude does the work through `/architecture`.
- No trigger on `main`, on branches that don't touch `apps/` or `packages/`, or when the doc is current.

## Design
- `docs/architecture/target-architecture.md`: Markdown copy of the diagram (layers, apps, packages, data, external services, ops, full route explorer, scheduled tasks, runtime, deployment and markets notes). Header names the diagram as the source of truth. Re-synced only with `/architecture target`.
- `docs/architecture/current-architecture.md`: describes the code on the branch the file lives on. A feature branch writes its additions as if merged, so the doc reaches `main` with the feature's PR. Other open PRs appear only in an In-flight table. On a merge conflict, keep both sides.
- `docs/architecture/legacy-architecture.md`: moved from `docs/`.
- `.claude/skills/architecture/SKILL.md`: `/architecture` (update current doc from the branch's diff, check, commit on the branch) and `/architecture target`.
- `.claude/hooks/architecture-check.sh [session|stop]`: blocks the end of a turn when the branch has non-merge commits touching `apps/` or `packages/` that aren't on `origin/main`, and none of the file's updates on the branch are newer. Blocks at most once in a row (`stop_hook_active`).
- `/migrate` Phase 4 step 4 and `CLAUDE.md` point to the skill and the folder.

## Calls made by Claude
- The current doc is updated on the feature branch (not after merge on `main`), so it ships with the PR and needs no extra docs PR per feature (2026-12-06).
- Only `apps/` and `packages/` changes trigger the hook; docs or `.claude/` changes don't affect the architecture (2026-12-06).
- Legacy doc moved into `docs/architecture/` too, since the three docs link to each other (2026-12-06, proposed in the plan and approved).

## Changelog

### 2026-12-06: merged in #25
- **Why:** PR [#25](https://github.com/NivSolomon-Socal/LaNeta/pull/25) was merged into `main` (merge commit `50a6d54`, 2026-12-06 17:39 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-06: architecture docs and the /architecture skill
- **Why:** keep the current architecture doc updated after each feature, and have the target architecture in the repo, visible on GitHub. **Asked by:** the user, who chose `docs/architecture/` as the folder.
- **Changed:** the three untracked docs moved into `docs/architecture/` and committed; the target doc checked against the diagram (adds the source-of-truth header, the Chatbase support flow, the scheduled-tasks intro); the current doc rewritten to match `main` at `04fc56b`; new skill, hook and wiring.
- **Commits:** `08687a8` architecture-docs: architecture docs in docs/architecture and the /architecture skill
- **Files:** `docs/architecture/*.md`, `.claude/skills/architecture/SKILL.md`, `.claude/hooks/architecture-check.sh`, `.claude/settings.json`, `.claude/skills/migrate/SKILL.md`, `CLAUDE.md`.
- **Tests:** no code tests (docs and a hook script); see Verification.
- **Checked:** hook scenarios in a throwaway worktree; `git check-ignore` prints nothing for the new files; settings JSON parses; model, enum and migration counts match the schema.

## Implementation
| Path | Role |
|---|---|
| `docs/architecture/target-architecture.md` | Target, copy of the diagram |
| `docs/architecture/current-architecture.md` | What's in the code |
| `docs/architecture/legacy-architecture.md` | Old system |
| `.claude/skills/architecture/SKILL.md` | `/architecture`, `/architecture target` |
| `.claude/hooks/architecture-check.sh` | SessionStart reminder, Stop block |

- `08687a8` 2026-12-06 architecture-docs: architecture docs in docs/architecture and the /architecture skill

## Verification
Run on 2026-12-06 in a throwaway worktree from `origin/main`:
1. No commits of its own → nothing.
2. Docs-only commit → nothing.
3. Commit changing `apps/` → block (valid JSON), "changes apps/ or packages/ in 1 commit(s) but hasn't updated …"; `stop_hook_active: true` → nothing; `session` → reminder.
4. Doc updated after that → nothing.
5. Commit changing `packages/` after the update → block, "1 commit(s) … after … was last updated".
