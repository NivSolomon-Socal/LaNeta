---
name: next
description: Recommend the next functionality to transfer from the old La Neta repos, based on MIGRATION.md, open branches/PRs and dependencies. Use when the user asks "what's next?", "which functionality should we transfer next?", or wants a migration status overview.
---

# What to migrate next

Everything here is read-only.

1. Read `MIGRATION.md`. Cross-check it with reality: `git branch -a`, `gh pr list --state all --json number,title,headRefName,baseRefName,state`, and whether the routes it lists exist under `apps/api/app/api/`. If the tracker has drifted, say what's out of date. Fix it only after approval.
2. Choose from the rows that are `todo` and whose dependencies are all `merged` into `main`. A dependency that only has a branch or an open PR blocks the row by default: name the blocking PR so the user can merge it first. If the only blocker is one open PR whose branch is based on `main`, list the row as "possible stacked on #<n>" (CLAUDE.md's stacked-branch exception; the user approves it per case), but still prefer rows that need no stacking. Prefer, in this order:
   1. Unblockers that other rows depend on (e.g. shared wrappers like `withRole`, `withRateLimit`).
   2. Small player-facing API pieces that complete a flow already started.
   3. Large areas (admin, campaigns, worker, telegram-bot, frontends), later and split into smaller branches.
3. If a candidate is fuzzy, ask the **legacy-mapper** agent for a quick size estimate (number of endpoints, models and side effects).
4. Answer with:
   - **Status:** one line each for done, in flight (with its PR) and remaining.
   - **Recommendation:** one functionality, with a branch name, why it comes now, what it depends on, and a rough size.
   - **After that:** the 2 next options.
   - The question: "Start `/migrate <name>`?"
