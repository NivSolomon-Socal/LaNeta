---
name: pr-check
description: Check that a branch/PR contains only what its functionality needs (scan for leftovers) and keep stacked branches in sync after a fix to a base branch. Use before pushing or opening a PR, when the user asks "does the PR contain only what it needs? scan for leftovers", or "fix X and update the relevant PR(s)".
argument-hint: "[branch — default: current] | sync <base-branch>"
---

# PR check

## A. Leftover scan (read-only)

Compare the branch with its base (the PR base, or the branch it was created from): `git diff --stat <base>...<branch>` and `git diff <base>...<branch>`.

Flag each of these with `path:line`:

- **Out-of-scope files:** files that don't belong to this functionality (scaffold remnants, another functionality's code, unrelated refactors or formatting churn).
- **Generated or local files:** `src/generated/**`, `.next/`, `*.tsbuildinfo`, `.env`/`.env.local`, `.DS_Store`, coverage, k6 or newman output, and Postman environments that contain real values.
- **Secrets:** grep the diff for `sk_test_`, `sk_live_`, `whsec_`, `Bearer ey`, `postgresql://` with a password, and API keys. If one was ever pushed, say it needs rotating.
- **Debug leftovers:** `console.log` outside error paths, `debugger`, `.only(`/`.skip(` in tests, commented-out blocks, TODOs without an owner.
- **Dead exports:** exports, dependencies or `package.json#exports` entries nothing uses (grep the repo for each new export).
- **Forbidden by CLAUDE.md:** SMTP or Nodemailer anywhere except `e2e/parity/offline-smtp.cjs`, and `feat/` branch names.
- **Next.js's `AGENTS.md` block:** `next dev` re-adds it. Committing it is fine, and leaving it uncommitted keeps the diff dirty. Mention it rather than delete it.
- **Lockfile:** changes to `pnpm-lock.yaml` must match the `package.json` changes.
- **Commit messages:** each one is prefixed with the functionality and none says "wip" or "fix fix".

Report a short list, grouped as "must remove" and "worth a look", then **stop for approval** before changing anything. After the cleanup, run the `verify` skill again.

## B. Sync stacked branches (`sync <base>`)

Branches are stacked when one functionality depends on another that isn't merged (e.g. `nextjs-server → db → auth → onboarding → user-profile`).

1. Build the stack: `git log --oneline --graph --all`, plus `gh pr list --state open --json number,headRefName,baseRefName`.
2. Propose the order and get approval. Then, for each branch that sits on `<base>` (directly or through others), in stack order:
   - `git switch <child>`, then `git merge --no-ff <parent>`. Merge rather than rebase, so pushed history stays intact and nobody needs a force-push.
   - Resolve conflicts in favour of the child's own changes, and ask when unsure.
   - Run the `verify` skill, filtered to the affected workspaces, then `git push`.
3. If there's uncommitted work on a branch you need to switch to, stop and ask. Never stash without a unique tag.
4. Report: each branch → new head commit, verify result, and the PR link.
