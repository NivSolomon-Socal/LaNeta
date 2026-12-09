# Workflow: stacked branches when needed

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `workflow-stacking` |
| **PR** | [#53](https://github.com/NivSolomon-Socal/LaNeta/pull/53) → `main` |
| **Dates** | started 2026-12-08 · merged 2026-12-08 |
| **Last updated** | 2026-12-08 |
| **Last logged commit** | `e654d7d` workflow-stacking: allow a stacked branch when it's needed |
| **Tests** | none (docs and skills only) |
| **Depends on** | nothing |

## Why
The rules allowed only independent branches from `main`: "Never stack a branch on another unmerged branch." That blocked work whose code depends on an open PR until the PR merged. The trigger was email step 3 (the unsubscribe route): it needs the unsubscribe token from `@laneta/core/email`, which exists only on `email` (#26). The user asked to allow stacking when it's needed, to unblock the flow.

## Goals
1. Independent branches from `main` stay the default.
2. A branch may be stacked on another functionality's unmerged branch when it actually needs that branch's code, with the user's approval each time.
3. Every PR still targets `main` and shows only its own functionality, so reviews and `/pr-check` don't change for reviewers.
4. The skills that enforced "never stack" apply the new rule instead of contradicting it.

## Non-goals
- PRs whose base is another feature branch: a stacked branch opens its PR into `main`, after its base merges.
- Stacks deeper than one level.
- Changes to the Stop hooks: they compare with `origin/main` and stay correct for a stacked branch (at worst one extra `/architecture` run after the base is merged in).

## Anti-goals
- Stacking for convenience, or without the user's yes for that base.
- A stacked branch whose PR repeats the base's commits (a squash-merged base). The rule requires a merge commit, and part D of `/pr-check` checks it.
- A merge between branches without approval: bringing the base or `main` into a stacked branch stays a merge that needs approval.

## Design
### The rule (CLAUDE.md, "One branch per functionality")
Stacking is allowed only when all three hold:
1. **Needed:** the branch uses code that exists only on the base branch, and the base has an open PR into `main`.
2. **Approved each time:** proposed naming the base and its PR; created only after the user says yes.
3. **One level:** the base is itself based on `main`.

Working on a stacked branch:
- Created with `git switch -c <name> origin/<base>`; the build log gets a **Stacked on** row.
- No PR until the base PR is merged.
- The base PR is merged with a merge commit, not a squash. If it was squashed anyway, the stacked branch is rebuilt from `main` (cherry-picking its own commits), after approval.
- Base changes during review come in by merging the base into the stacked branch (approval needed).
- After the base merges: merge `main` in (approval), `/verify`, `/pr-check`, ask before opening the PR into `main`.

### Skills
| Skill | Change |
|---|---|
| `/migrate` | Phase 1 offers the stacked option when a dependency is unmerged and the conditions hold; the plan template shows "stacked on <base> (#n)"; Phase 3 creates the branch from the base when approved; Phase 4 runs `/pr-check` part D and opens no PR until the base merges |
| `/next` | A row blocked only by one open PR based on `main` is listed as "possible stacked on #n"; rows that need no stacking are still preferred |
| `/pr-check` | B2 sends an approved stacked branch to the new part D. **Part D**, while the base is open: one level, contains the latest base, only its own commits past the base, leftover scan against the base, reminder that the base must be merged with a merge commit. After the base merges: check it was a merge commit (else propose a rebuild), then merge `main` (part C) and run A and B |
| `/build-log` | Optional **Stacked on** row in the status table |

## Calls made by Claude
- The stacked branch opens no PR (not even a draft into the base branch) until the base merges, so every PR stays "into `main`, only its own work" (2026-12-08; in the approved plan).
- Merge commit required for a base PR; squash handled by rebuilding the stacked branch (2026-12-08; in the approved plan).
- Hooks left unchanged after checking how they compare with `origin/main` (2026-12-08).

## Changelog

### 2026-12-08: merged in #53
- **Why:** PR [#53](https://github.com/NivSolomon-Socal/LaNeta/pull/53) was merged into `main` (merge commit `63eb037`, 2026-12-08 09:51 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-08: PR #53 opened
- **Why:** the rule change is ready. **Asked by:** the user ("yes, open the PR").
- **Changed:** status 🔵 branch only → 🟡 PR open (#53 → `main`).

### 2026-12-08: stacked branches allowed when needed
- **Why:** unblock work that depends on an open PR (first case: email step 3 on #26). **Asked by:** the user ("change the Claude.md rules to enable it when it needed in order to unblock the working flow"; plan approved: "create a branch for rule changes - then implement the logic").
- **Changed:** "never stack" → independent by default, stacked only when needed and approved, one level, PR after the base merges.
- **Commits:** `e654d7d` workflow-stacking: allow a stacked branch when it's needed
- **Files:** `CLAUDE.md`, `.claude/skills/migrate/SKILL.md`, `.claude/skills/next/SKILL.md`, `.claude/skills/pr-check/SKILL.md`, `.claude/skills/build-log/SKILL.md`.
- **Checked:** no remaining "never stack" wording in `CLAUDE.md` or `.claude/` (grep); hooks read for how they treat a stacked branch.

## Implementation
- Commits (oldest first):
  - `e654d7d` 2026-12-08 workflow-stacking: allow a stacked branch when it's needed

## Verification
- 2026-12-08: docs and skills only; no code, so no test run. `grep -rn "Never stack\|never stacked" CLAUDE.md .claude/` finds only the new "Never stack without the user's explicit yes" in `/migrate`.

## Open issues & follow-ups
- Until #53 is merged, `main`'s CLAUDE.md still forbids stacking; email step 3 on `email` (#26) needs the user's one-time approval in the meantime, or this PR merged first.
