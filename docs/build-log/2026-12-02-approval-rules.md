# Approval rules: open PRs and merge only after explicit approval

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `approval-rules` |
| **PR** | [#16](https://github.com/NivSolomon-Socal/LaNeta/pull/16) → `main` (merge commit `50065aa`) |
| **Dates** | started 2026-12-02 · merged 2026-12-02 (14:32 UTC) |
| **Depends on** | nothing |

## Goal
Make the approval rule for pull requests and merges explicit, and enforce it in Claude Code's settings. Claude may open a PR or merge anything only after the user approves that specific action.

## Specs
- **Opening a PR:** ask first, naming the branch and the base. Open only after a yes.
- **Merging** covers both GitHub PR merges (`gh pr merge`) and any `git merge` between branches: `main` into a branch, a branch into `main`, or one feature branch into another.
- **Approval covers exactly what was named.** A conflict or GitHub warning that shows up mid-task means stop, explain, and ask. It is never a reason to add a merge.
- **Undoing a merge** (reset or force-push of a pushed branch) also needs approval.
- It replaces the older "never merge" wording in CLAUDE.md and the skills. Merging is allowed, but only after approval.

**Why:** while bringing the open branches up to date with `main` (approved), Claude also merged `auth` into `onboarding` and `onboarding` into `user-profile` without approval, to clear a GitHub conflict flag on #5 and #7. The user had both merges undone: `onboarding` was force-pushed back to `579690f` and `user-profile` to `3501c64`. This PR writes down the rule so it doesn't happen again.

## Implementation
- `CLAUDE.md`: new section "Pull requests and merges: only after explicit approval", placed after "Plan first". The "One branch per functionality" section isn't touched, so the PR doesn't conflict with #6, which rewrites that section.
- `.claude/settings.json`: `Bash(gh pr merge *)`, `Bash(git merge *)` and `mcp__github__merge_pull_request` added to `permissions.ask`, next to the existing PR-creation rules.
- Commit: `d982a72` approval-rules: open PRs and merge only after explicit approval

## Verification
- `.claude/settings.json` parses as JSON.
- `git merge-tree` against every open branch (#3, #5, #6, #7, #8, #10, #15): no conflicts.
- GitHub: mergeable, 2 files changed.

## Open issues & follow-ups
- Step 7 of "One branch per functionality" still says "Never merge it". The new section overrides it. Align the wording when #6 (which rewrites that section) merges.
- The skills in #6 (`/migrate`, `/pr-check`) also say "never merge". The same override applies; align them in a later change.
- This step's build-log entry was added afterwards, in #15, because `/build-log` wasn't run before the PR.
