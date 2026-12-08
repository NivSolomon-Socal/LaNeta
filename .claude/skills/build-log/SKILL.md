---
name: build-log
description: Document each building step of a project as a Markdown file that tracks every change to it - the design as it stands now (why, goals, non-goals and anti-goals, approaches, design, ops, calls made by Claude), a dated Changelog with one entry per change (what, why, who asked, commits, files, tests, how it was checked), the full commit list and verification - in docs/build-log/, plus an index with a project-wide timeline. Project-agnostic. Runs automatically: a Stop hook asks for it as soon as a feature branch has commits its entry doesn't record (including a new feature with no entry yet). Also use after a step/feature/branch is verified and before asking to open its PR, after every later change to a step (review fixes, follow-ups, main merged in), when the user says "document this step", "update the build log", "write the build log", "/build-log sync" to refresh every step's status and the timeline, or "/build-log retro" to rebuild the log for past steps from git history and PRs.
argument-hint: "[step/branch — default: current branch] | sync | retro"
---

# Build log: $ARGUMENTS

Keeps a running record of how the system was built: one Markdown file per building step, written for a developer who joins later and wants to know **what was decided, what was built, why, and every change made since**. It works in any git repo. Nothing here is tied to a specific project.

A step file answers two questions without making the reader replay history:
- **How does it work now?** The design sections always describe the current state. When behaviour changes, rewrite that part in place.
- **What changed, when, and why?** The Changelog records every change as a dated entry, newest first.

## Where it writes

- `docs/build-log/<YYYY-MM-DD>-<step>.md`: one file per step. `<step>` is the branch or feature name in kebab-case, and the date is the step's first commit.
  - Why one file per step: when several branches are in flight, each one adds only its own file, so the log never causes merge conflicts.
- `docs/build-log/README.md`: the index (a table of all steps in date order) and the project timeline.
  - From a step's branch, touch only that step's row. Different branches may each add a row; on a conflict, keep every row and re-sort.
  - Refresh every other row, and the timeline, only in `/build-log sync`.

If the project already has a different docs folder convention (check CLAUDE.md / README), follow it and mention the path you chose.

## Modes

### `/build-log [step]`: document one step (default: the current branch)

Run it when the step is first verified, and again after **every** later change to the branch: review fixes, follow-ups, a decision that changed, `main` merged in, the PR opened, merged or closed.

1. **Gather facts (read-only).** Don't invent anything you can't point to.
   - `git fetch origin`, then find the base: `git merge-base origin/main HEAD` (use the repo's default branch if it isn't `main`).
   - `git log --no-merges --format='%h %ad %s%n%b' --date=short <base>..HEAD` for every commit and its body. Also `git log --merges --format='%h %ad %s' --date=short <base>..HEAD` for merges of `main` into the branch.
   - If the file exists, read its **Last logged commit**. The new changes are `git log --no-merges <last-logged>..HEAD ^origin/main`.
   - `git diff --stat <base>..HEAD` and read the important parts of the diff: new packages, public APIs, routes, schema/migrations, env vars, config. For an update, read `git diff <last-logged>..HEAD` too.
   - If a PR exists: `gh pr view --json number,title,state,body,baseRefName,mergedAt,closedAt,url,reviews,comments`. The PR body usually has the best summary of specs and verification; review comments often explain why a fix was made.
   - The project's CLAUDE.md / README / architecture notes, for the goal and the decisions this step follows.
   - Tests added or changed (`*.test.*`, `*.spec.*`, e2e, load tests), and test counts from this session's run, commits or the PR.
   - What the user asked for in this conversation, so each change can say who asked.
2. **Write or update the step file** with the template below.
   - **New file:** fill in the template. The Changelog starts with one entry: the step's first version.
   - **Existing file in this layout:**
     - Add a Changelog entry for the new changes, at the top.
     - Rewrite the design sections that no longer match the code, so they describe it as it is now. Don't leave "this changed later" notes there: the Changelog holds the history.
     - Add the new commits to Implementation, and update the file table.
     - Refresh the status table, including **Last updated**, **Last logged commit** and **Tests**.
     - Move anything that was resolved out of Open issues: it becomes part of the Changelog entry that resolved it.
   - **Existing file in an older layout** (no Changelog section): don't restructure or rewrite what is there. Refresh its status table, and add a `## Changelog` section at the end (newest first) with an entry for the new changes, plus a **Last logged commit** row in the status table.
3. **Update the index** (`docs/build-log/README.md`): add or update this step's row, including **Last updated**.
4. **Commit it on the same branch**, so the log ships with the step's PR. Use the project's commit-message convention (e.g. `<step>: build log - <what changed>`). This commit touches only `docs/build-log/`, so it doesn't count as a new change: **Last logged commit** names the latest commit that changed anything else.
5. Report the path and a 2-line summary of what the entry now records.

### `/build-log sync`: refresh every step's status and the project timeline

Run it on a documentation branch from an up-to-date `main` (follow the project's branch/PR rules), or as part of a docs step. It is the only mode that changes rows of steps other than the current one.

1. Gather the events:
   - All PRs: `gh pr list --state all --limit 200 --json number,title,state,headRefName,baseRefName,createdAt,mergedAt,closedAt,url`.
   - Direct commits and reverts on main: `git log --first-parent --format='%h %ad %s' --date=short origin/main`.
   - Force-pushes to main, which can remove a merged PR from its history: `gh api 'repos/{owner}/{repo}/activity?ref=refs/heads/main&per_page=100' --jq '.[] | "\(.timestamp) \(.activity_type) \(.before[0:7])->\(.after[0:7])"'`.
   - For a PR that `gh` calls merged, check that it is still on main: `git merge-base --is-ancestor <merge commit> origin/main`.
2. **Index rows:** for every step, set Status, PR and Last updated from `gh`/`git`. Last updated is the date of the step's latest commit, merge or close. Add a row for any step that has a PR or merged branch but no row yet. If its file exists only on its own open branch, link to the name it will have and say so in the summary. Write a minimal file (as in `/build-log [step]`) only for a merged or closed step that has none.
3. **Step files:** in the status table of each step whose status changed, update Status, PR and Dates. In a file with a Changelog, also add one entry for the change (e.g. "Merged in #3", "Closed, replaced by #10", "Reverted in #19"). In an older-layout file, change only the status table. Don't touch anything else, and don't touch files of steps whose branches are still open: their own branch updates them.
4. **Timeline:** rebuild the `## Timeline` section of the index from step 1, oldest first. It gets one row per event:
   - a PR merged, closed without merging, or reverted
   - a commit straight to `main` (no PR)
   - a step removed later

   Each row: date, event, PR, step (link to its file), one line on what it changed.
5. Check before committing: every PR number, branch, date and status in the index and the timeline must match `gh`/`git`.
6. Commit, push, and ask before opening the PR.

### `/build-log retro`: rebuild the log for past steps

1. List the steps as in `sync` step 1, plus `git branch -a`.
2. For each step, gather facts as in `/build-log [step]` step 1, using the PR's head branch (or the merge commit's range) instead of `HEAD`. If a branch kept moving after its PR closed, document the latest state and say so. Build the Changelog from the commit history: group commits into one entry per day and purpose.
3. Write one file per step, then the index and the timeline as in `sync`. Mark steps that are not merged clearly (see Status). Don't present open or closed work as done.
4. Commit all of it on a dedicated documentation branch (follow the project's branch/PR rules) and ask before opening a PR.
5. Check accuracy before reporting, as in `sync` step 5.

## Step file template

The status table, **Changelog** and **Implementation** are required. Every other section is optional: keep the ones that fit the step and leave out the rest, rather than writing "none". A small step may only need Why, Goals, Design, Changelog, Implementation and Verification. A step with an external service, a schema change or a real choice between designs uses more of them.

```markdown
# <Step title>: <what it adds, in a few words>

| | |
|---|---|
| **Status** | ✅ merged / 🟡 PR open / 🔵 branch only / ⛔ closed, not merged / ↩️ reverted / 🗑️ merged, later removed |
| **Branch** | `<branch>` |
| **PR** | [#<n>](<url>) → `<base>` (or "none") |
| **Dates** | started <YYYY-MM-DD> · merged/closed <YYYY-MM-DD> |
| **Last updated** | <YYYY-MM-DD> |
| **Last logged commit** | `<short hash>` <subject> |
| **Tests** | <per workspace, e.g. db 2, core 18, api 69> (<YYYY-MM-DD>) |
| **Depends on** | <earlier steps, or "nothing"> |
| **Stacked on** | `<base>` (#<n>): only for a stacked branch (CLAUDE.md exception); once `main` is merged in after the base merged, change it to "was stacked on `<base>` (#<n>), merged <date>" |

## Why
The problem in a few sentences: what it costs or blocks today, and what this step changes.

## What we verified (<YYYY-MM-DD>)
Facts checked against the real thing before designing: an external API, the old code, the live data. Say how each was checked, and flag anything the docs don't mention or that hasn't been observed yet.

## Goals
1. Numbered, each one testable.

## Non-goals
- What this step deliberately does not do, and where it goes instead.

## Anti-goals
- What must never happen as a result of this step (data loss, a failed signup, a silent delete…).

## Approaches
**A. <name>.** What it is, its cost.
**B. <name> (picked).** What it is, its cost, and why it won.
Who picked it: the user, or Claude.

## Design
How it works **now**. One subsection per area the step touches, in the order a request flows through them. For example:
### Data
Schema, enums, migrations (additive or not, backfill or not).
### API
Method, path, auth, request/response shape, status codes.
### Webhook / jobs / email / admin
Triggers, idempotency, retries, templates, what the UI shows.
### Config
Env vars: name, required or not, default, what it controls.
Name the deliberate changes from the old behaviour, and why.

## Ops, in order
1. What must happen outside the code, in order: migrations, env vars, dashboards, external accounts, cleanup.

## Calls made by Claude
Decisions the user didn't make explicitly, listed so they can be corrected:
- <decision> (<YYYY-MM-DD>)

## Changelog
Every change to this step, newest first. One entry per change (a feature, a fix round, a merge of `main`, a status change), not per commit.

### <YYYY-MM-DD>: <what changed, in a few words>
- **Why:** the problem, review comment or request behind it. **Asked by:** the user / a review (PR #n) / Claude.
- **Changed:** behaviour before → after, concretely (status codes, names, limits). Note any design section rewritten.
- **Commits:** `<hash>` <subject>, one per line.
- **Files:** `<path>` (what changed), for the files that matter.
- **Tests:** <before> → <after> per workspace, and which new tests cover the change.
- **Checked:** lint / types / build / tests, and live or manual checks with their numbers.

## Implementation
How it is built:
| Path | Role |
|---|---|
| `<path>` | <what it does> |
- Libraries and versions worth knowing.
- All commits, oldest first (from `git log --no-merges <base>..HEAD`): `<hash>` <YYYY-MM-DD> <subject>, one per line. Merges of `main` into the branch on separate lines, marked "merge".

## Verification
The current state: what passes now, and the latest live or manual runs with their numbers. Earlier runs belong in the Changelog entry they checked.

## Open issues & follow-ups
Only what is still open: known gaps, decisions waiting on the user, what must happen before merge or deploy. When one is resolved, remove it here and record it in the Changelog.
```

## Index template (`docs/build-log/README.md`)

```markdown
# Build log

How <project> was built, one step at a time. Each step has a file with its design, a changelog of every change, and its implementation. Written by the `build-log` skill.

Status: ✅ merged · 🟡 PR open · 🔵 branch only · ⛔ closed, not merged · ↩️ reverted · 🗑️ merged, later removed

| # | Date | Step | Status | PR | Last updated | Summary |
|---|---|---|---|---|---|---|
| 1 | 2026-01-01 | [Scaffold](2026-01-01-scaffold.md) | ✅ merged | #1 | 2026-01-02 | Monorepo + first app |

## Timeline

Every merge, close, revert and direct commit on `main`, oldest first. Rebuilt by `/build-log sync`; last synced <YYYY-MM-DD>.

| Date | Event | PR | Step | What changed |
|---|---|---|---|---|
| 2026-01-02 | ✅ merged | #1 | [Scaffold](2026-01-01-scaffold.md) | Monorepo + first app |
```

Number the step rows by date order; numbers can shift when an older step is added in retro, that's fine.

## Writing rules

- Facts only, each traceable to a commit, diff, PR or doc. If something is unknown, write "unknown" rather than guessing.
- **Every change gets a Changelog entry.** A commit that isn't covered by an entry is a gap. Before reporting, check that every commit after the previous Last logged commit is in an entry.
- **Current state in the design, history in the Changelog.** A reader of Design should never have to read the Changelog to know how the code works today.
- Design before implementation: Why, Goals and Design describe what the step had to achieve independent of how it was coded.
- Say who decided: a choice the user made is stated as decided; a choice Claude made goes under "Calls made by Claude", and its Changelog entry says "Asked by: Claude".
- Anti-goals are hard limits, not wishes: each one should be something a test or a review can check.
- Be concrete: paths, names, versions, status codes, numbers, before → after. Skip boilerplate and anything obvious from a file name.
- Keep the design sections as short as the step allows. The Changelog grows with the step; keep each entry to a few lines and link to the PR for the full discussion.
- Never paste secrets, tokens, connection strings with passwords, or real personal data, even if they appear in the diff or PR.
