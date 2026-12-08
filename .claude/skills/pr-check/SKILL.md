---
name: pr-check
description: Before opening a PR, check that a branch contains only what its functionality needs (leftover scan) and that it is independent - based on the latest main, no commits from other unmerged branches, every dependency already on main - so it can merge into main on its own. Also brings a branch up to date with main, and checks a stacked branch (based on another open PR's branch) before and after its base merges. Use before pushing or opening a PR, when the user asks "does the PR contain only what it needs? scan for leftovers", "check dependencies", or "update the branch / PR with main".
argument-hint: "[branch — default: current] | update [branch]"
---

# PR check

Every PR targets `main` and must merge on its own. Run A and B before asking to open a PR.

## A. Leftover scan (read-only)

Compare the branch with `main`: `git fetch origin`, then `git diff --stat origin/main...<branch>` and `git diff origin/main...<branch>`.

Flag each of these with `path:line`:

- **Out-of-scope files:** files that don't belong to this functionality (scaffold remnants, another functionality's code, unrelated refactors or formatting churn).
- **Generated or local files:** `src/generated/**`, `.next/`, `*.tsbuildinfo`, `.env`/`.env.local`, `.DS_Store`, coverage, newman output, and Postman environments that contain real values.
- **Secrets:** grep the diff for `sk_test_`, `sk_live_`, `whsec_`, `Bearer ey`, `postgresql://` with a password, and API keys. If one was ever pushed, say it needs rotating.
- **Debug leftovers:** `console.log` outside error paths, `debugger`, `.only(`/`.skip(` in tests, commented-out blocks, TODOs without an owner.
- **Dead exports:** exports, dependencies or `package.json#exports` entries nothing uses (grep the repo for each new export).
- **Forbidden by CLAUDE.md:** SMTP or Nodemailer anywhere except `e2e/parity/offline-smtp.cjs`, and `feat/` branch names.
- **Next.js's `AGENTS.md` block:** `next dev` re-adds it. Committing it is fine, and leaving it uncommitted keeps the diff dirty. Mention it rather than delete it.
- **Lockfile:** changes to `pnpm-lock.yaml` must match the `package.json` changes.
- **Commit messages:** each one is prefixed with the functionality and none says "wip" or "fix fix".

Report a short list, grouped as "must remove" and "worth a look", then **stop for approval** before changing anything. After the cleanup, run the `verify` skill again.

## B. Dependency check (read-only, before opening a PR)

The PR must be mergeable into `main` without any other open PR. After `git fetch origin`, check each item:

1. **Up to date with main:** `git merge-base --is-ancestor origin/main <branch>`. If it fails, run part C first.
2. **Only this functionality's commits:** `git log --oneline --no-merges origin/main..<branch>`. Every commit is prefixed with this functionality. A commit from another functionality means the branch is stacked on unmerged work, which is a blocker. If the build log records it as an approved stacked branch, run part D instead of reporting it as a stray dependency.
3. **Dependencies are on main:** for everything the diff uses but doesn't add, confirm it exists on `origin/main` (`git show origin/main:<path>` or `git grep <symbol> origin/main`). That covers `@laneta/*` subpath exports, wrappers and helpers in `apps/api/lib`, test helpers, Prisma models, fields and migrations, and env vars. Cross-check the "Depends on" rows in `MIGRATION.md`: each must be `merged`.
4. **Migrations:** any new migration's timestamp is later than the newest one on `origin/main`. If another open PR also adds a migration, note which should merge first.
5. **Overlap with other open PRs:** `gh pr list --state open --base main --json number,headRefName,files`. List files this branch shares with another PR, which means a merge-conflict risk. That isn't a blocker, but say which PR should merge first.
6. **Builds alone:** the `verify` result on this branch (which is `main` + only this branch's commits) is green.
7. **PR base:** if a PR already exists, `gh pr view --json baseRefName` is `main`. If not, propose retargeting it (`gh pr edit <n> --base main`).

Report "independent ✅, base main", "stacked on #<n>, PR after it merges" (part D), or the list of blockers. On a blocker, don't open the PR. Propose a fix and wait for approval: move the missing piece into this branch if it belongs to this functionality, otherwise wait for the other PR to merge, then run part C.

## D. Stacked branch (read-only)

For a branch created on another functionality's unmerged branch under CLAUDE.md's stacked-branch exception (its build log has a **Stacked on** row). Find the base PR: `gh pr list --state all --head <base> --json number,state,mergedAt,mergeCommit`.

**While the base PR is open:**
1. The base branch is based on `main` (`git log --oneline --no-merges origin/main..origin/<base>` has only the base's own commits): one level of stacking, never more.
2. The branch contains the latest base: `git merge-base --is-ancestor origin/<base> <branch>`. If not, propose merging the base into it (a merge, so ask first).
3. Apart from the base's commits, only this functionality's commits: `git log --oneline --no-merges origin/<base>..<branch>`.
4. Run part A on `git diff origin/<base>...<branch>` (this branch's own changes).
5. Report "stacked on #<n>: no PR until it merges". Remind the user that #<n> must be merged **with a merge commit, not a squash**.

**After the base PR merges:**
1. It was merged with a merge commit: the base's head commit is an ancestor of `origin/main` (`git merge-base --is-ancestor origin/<base> origin/main`). If it isn't (squash or rebase merge), stop: propose rebuilding the branch from `main` (new branch, cherry-pick only this functionality's commits) and wait for approval.
2. Propose merging `main` into the branch (part C; a merge, so ask first). Then run parts A and B as for any branch. The branch is now independent, and its PR can be proposed with base `main`.

## C. Update from main (`update [branch]`)

Use it when `main` moved (another PR merged), before re-requesting review, or when B.1 fails.

1. If the branch has uncommitted work, stop and ask. Never stash without a unique tag.
2. `git switch <branch> && git fetch origin && git merge --no-ff origin/main`. Merge rather than rebase, so pushed history stays intact and nobody needs a force-push.
3. Resolve conflicts in favour of `main` for code other functionalities own and in favour of the branch for its own changes, and ask when unsure.
4. Run the `verify` skill, then `git push`.
5. Report: new head commit, verify result, and the PR link.
