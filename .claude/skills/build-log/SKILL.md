---
name: build-log
description: Document each building step of a project as a Markdown file - the specs (goal, requirements, contracts, decisions) and the implementation (what was built, where, how it was verified) - in docs/build-log/, plus an index. Project-agnostic. Use after a step/feature/branch is verified and before asking to open its PR, when the user says "document this step", "update the build log", "write the build log", or "/build-log retro" to rebuild the log for past steps from git history and PRs.
argument-hint: "[step/branch — default: current branch] | retro"
---

# Build log: $ARGUMENTS

Keeps a running record of how the system was built: one Markdown file per building step, written for a developer who joins later and wants to know **what was decided, what was built, and why**. It works in any git repo. Nothing here is tied to a specific project.

## Where it writes

- `docs/build-log/<YYYY-MM-DD>-<step>.md`: one file per step. `<step>` is the branch or feature name in kebab-case, and the date is the step's first commit.
  - Why one file per step: when several branches are in flight, each one adds only its own file, so the log never causes merge conflicts.
- `docs/build-log/README.md`: the index, a table of all steps in date order.
  - Different branches may each add a row; on a conflict, keep every row and re-sort.

If the project already has a different docs folder convention (check CLAUDE.md / README), follow it and mention the path you chose.

## Modes

### `/build-log [step]`: document one step (default: the current branch)

1. **Gather facts (read-only).** Don't invent anything you can't point to.
   - `git fetch origin`, then find the base: `git merge-base origin/main HEAD` (use the repo's default branch if it isn't `main`).
   - `git log --format='%h %ad %s%n%b' --date=short <base>..HEAD` for commits and their bodies.
   - `git diff --stat <base>..HEAD` and read the important parts of `git diff <base>..HEAD`: new packages, public APIs, routes, schema/migrations, env vars, config.
   - If a PR exists: `gh pr view --json number,title,state,body,baseRefName,mergedAt,url`. The PR body usually has the best summary of specs and verification.
   - The project's CLAUDE.md / README / architecture notes, for the goal and the decisions this step follows.
   - Tests added (`*.test.*`, `*.spec.*`, e2e, load tests) and any test counts reported in commits or the PR.
2. **Write the step file** using the template below. If the file already exists (the step was documented earlier and has moved on), update it in place: refresh status, add new commits under Implementation, and add an "Updates" entry rather than rewriting history.
3. **Update the index** (`docs/build-log/README.md`): add or update this step's row.
4. **Commit it on the same branch**, so the log ships with the step's PR. Use the project's commit-message convention (e.g. `<step>: build log`).
5. Report the path and a 2-line summary.

### `/build-log retro`: rebuild the log for past steps

1. List the steps: `gh pr list --state all --limit 100 --json number,title,state,headRefName,baseRefName,createdAt,mergedAt,closedAt`, `git branch -a`, and `git log --first-parent origin/main` (for steps that were committed straight to main without a PR).
2. For each step, gather facts as in step 1 above, using the PR's head branch (or the merge commit's range) instead of `HEAD`. If a branch kept moving after its PR closed, document the latest state and say so.
3. Write one file per step plus the index. Mark steps that are not merged clearly (see Status). Don't present open or closed work as done.
4. Commit all of it on a dedicated documentation branch (follow the project's branch/PR rules) and ask before opening a PR.
5. Check accuracy before reporting: every PR number, branch, date and status in the index must match `gh`/`git`.

## Step file template

```markdown
# <Step title>

| | |
|---|---|
| **Status** | ✅ merged / 🟡 PR open / 🔵 branch only / ⛔ closed, not merged |
| **Branch** | `<branch>` |
| **PR** | #<n> → `<base>` (or "none") |
| **Dates** | started <YYYY-MM-DD> · merged/closed <YYYY-MM-DD> |
| **Depends on** | <earlier steps, or "nothing"> |

## Goal
One or two sentences: why this step exists and what it unlocks.

## Specs
What it had to do, before any code:
- Requirements and behaviour (endpoints with method/path/status codes, commands, UI flows).
- Contracts: request/response shapes, events, DB schema/migrations, public package APIs.
- Configuration: new env vars, services, infrastructure.
- Decisions and why, including deliberate changes from the old behaviour or from the plan.
- Out of scope: what was deferred and where it will go.

## Implementation
How it was built:
- Packages/apps/files added or changed (paths), and the role of each.
- Key design choices (patterns, libraries + versions, error handling, concurrency).
- Commits: `<hash>` <subject>, one line each.

## Verification
- Automated: lint / type-check / tests (counts) / build.
- Manual or live checks: API collections, load tests and their numbers, end-to-end runs.

## Open issues & follow-ups
Known gaps, findings to investigate, things that must happen before merge or deploy.
```

## Index template (`docs/build-log/README.md`)

```markdown
# Build log

How <project> was built, one step at a time. Each step has a file with its specs and implementation. Written by the `build-log` skill.

| # | Date | Step | Status | PR | Summary |
|---|---|---|---|---|---|
| 1 | 2026-01-01 | [Scaffold](2026-01-01-scaffold.md) | ✅ merged | #1 | Monorepo + first app |
```

Number the rows by date order; numbers can shift when an older step is added in retro, that's fine.

## Writing rules

- Facts only, each traceable to a commit, diff, PR or doc. If something is unknown, write "unknown" rather than guessing.
- Specs before implementation: describe what the step had to achieve independent of how it was coded.
- Be concrete: paths, names, versions, status codes, numbers. Skip boilerplate and anything obvious from a file name.
- Keep each step file short, usually 40–120 lines. Link to the PR for the full discussion.
- Never paste secrets, tokens, connection strings with passwords, or real personal data, even if they appear in the diff or PR.
