# Merge flow: live `MERGE-FLOW.md` with PR merge order and history

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `merge-flow`, then `merge-flow-history` |
| **PR** | [#11](https://github.com/NivSolomon-Socal/LaNeta/pull/11) and [#12](https://github.com/NivSolomon-Socal/LaNeta/pull/12) → `main` |
| **Dates** | started 2026-12-02 · merged 2026-12-02 (#11 at 13:03 UTC, #12 at 13:10 UTC) |
| **Depends on** | nothing |

## Goal
With several open PRs, some still stacked, it's hard to see which one can merge next. This step generates a document that always shows the safe merge order, what blocks each PR, and what already landed.

## Specs
- `pnpm merge-flow` builds `MERGE-FLOW.md` from the open PRs (`gh`) and the `origin` branches (`git`). It contains:
  - a Mermaid graph of how branches depend on each other
  - the merge order: topological, lowest PR number first
  - each PR's status (ready / blocked / retarget / conflicts / needs PR) and its next step: retarget a stacked PR to `main`, wait for a dependency, open a missing PR, or rebase because another PR changes the same files
  - a **History** section (#12):
    - a Mermaid `gitGraph` of `main`, with closed PRs shown as abandoned
    - a table of the last 20 merged or closed PRs: time, branch → base, result, merge commit, and who merged
    - a ⚠️ on any PR that merged into a branch other than `main`
- **Live updates:** Claude Code hooks rerun the script on session start, and after `gh pr …` or `git push`. Other commands are skipped, and a failed refresh never blocks Claude.
- `MERGE-FLOW.md` is gitignored, so the generated file never conflicts with anything.

## Implementation
- `scripts/merge-flow.mjs`: Node script, no dependencies. `--hook` mode reads the hook JSON on stdin and decides whether to regenerate.
- `package.json`: `merge-flow` script.
- `.claude/settings.json`: `SessionStart` and `PostToolUse` (Bash) hooks.
- `.gitignore`: `MERGE-FLOW.md`.
- Commits:
  - `e11c311` merge-flow: live MERGE-FLOW.md with the PR merge order
  - `7683580` merge-flow: history section with merged and closed PRs

## Verification
- `pnpm merge-flow` output matched the state at the time: #3 still targets the merged `db` branch, #5 and #7 are stacked, #6, #8 and #10 are independent, and `build-log` has no PR.
- History: #11, #2 and #1 shown as merged and #9 and #4 as closed, with times and merge commits matching GitHub.
- Hooks: a `PostToolUse` payload with `ls` doesn't write the file; one with `gh pr view` does.

## Open issues & follow-ups
- [#13](https://github.com/NivSolomon-Socal/LaNeta/pull/13) (open) proposes removing the merge flow: script, hooks and pnpm command. If it merges, mark this step as removed.
- Shared files flagged at the time: auth, redis and sports all change `pnpm-lock.yaml`, `apps/api/package.json` and `apps/api/.env.example`.
