---
name: verify
description: Run the full La Neta verification chain - install, Prisma generate, migrate the test DB, type-check, unit tests, build - and report a pass/fail table. After a merge into main it also marks the step merged in MIGRATION.md and the build log. Use before every commit/PR, after a branch is merged into main, and whenever the user asks "did it pass all the tests?" or "does it work?".
argument-hint: "[workspace filter, e.g. @laneta/api — default: whole repo]"
---

# Verify

Run these from the repo root and stop at the first hard failure. All of them are read-only and need no approval. If the user asks about specific branches ("nextjs-server & db passed?"), run the chain on each one in a separate worktree, e.g. `git worktree add ../LaNeta-verify-<branch> <branch>`, and remove the worktree afterwards.

1. **Preconditions.** Postgres must be up (`pg_isready`). If it's down, tell the user `brew services start postgresql` and stop. Check that `packages/db/.env` and `apps/api/.env.local` exist; if they're missing, point to the `.env.example` files.
2. `pnpm install --frozen-lockfile`. If the lockfile is out of date, report it; don't silently update it.
3. `pnpm turbo run db:generate`
4. `pnpm lint`, which runs `tsc --noEmit` in each workspace.
5. `pnpm test`, which runs vitest. The globalSetup migrates and seeds `laneta_test` on its own.
6. `pnpm build`

With a filter argument, add `--filter <arg>...` to steps 4–6.

## Report

```
| Step | Result | Notes |
| install | ✅ | |
| prisma generate | ✅ | |
| type-check | ✅ | 3 workspaces |
| unit tests | ❌ | 2 failed / 148 passed |
| build | ⏭ skipped | |
```

- For failures, show the relevant output (the failing test names and the first error), not the whole log.
- Say whether the failure comes from this branch's changes or was already there. Check by running the same test on the base branch in a worktree. Don't use `git stash`.
- Don't fix anything as part of this skill. Propose the fix and follow "Plan first".
- **After a merge into `main`:** run this on an up-to-date `main` (`git pull`). Once the suite is green, update the records in one change (this needs approval, since it's a commit):
  - `MIGRATION.md`: set the functionality's row to `merged`.
  - The build log: run `/build-log <step>` to set the step's entry in `docs/build-log/` to ✅ merged, with the merge date and this run's test counts, and update its row in `docs/build-log/README.md`. If the step has no entry yet, `/build-log` creates one from the merged PR.
