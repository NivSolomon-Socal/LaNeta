---
name: migrate
description: Transfer one functionality (auth, onboarding, user-profile, rewards, watchlist...) from the old La Neta repos into this monorepo, end to end - map old code, plan, wait for approval, branch, implement with unit tests, verify, leftover check, build log, commit/push, ask before PR, update MIGRATION.md. Use when the user says "migrate/transfer/port <X>", "start transferring X based on our workflow", or "go ahead with the next functionality".
argument-hint: <functionality>
---

# Migrate a functionality: $ARGUMENTS

Follow these phases in order. The rules in CLAUDE.md ("Plan first", "One branch per functionality", "Unit tests") still apply; this skill is how to apply them.

## Phase 1: Map (no approval needed)

1. Read `MIGRATION.md` for what's done, what's in flight, and what this functionality depends on.
2. Run `git status`, `git fetch origin` and `git branch -a`. Note uncommitted work. Check that every functionality this one depends on is `merged` into `main`. If one isn't, stop and tell the user which dependency is missing. Offer the options: `/next` (something else), wait for it to merge, or a **stacked branch** on it, but only when CLAUDE.md's conditions hold (the code needed exists only on that branch, the branch has an open PR into `main`, and that branch is itself based on `main`). Never stack without the user's explicit yes for that base.
3. Launch the **legacy-mapper** agent with the functionality name and anything the user already said about it. Don't read the old repos file by file in the main session. Ask the agent follow-up questions with SendMessage instead.
4. Skim the new code it will touch: the relevant `packages/core/src/*`, `apps/api/lib/*` (`withAuth`, `jsonError`) and `apps/api/test/helpers.ts`.

## Phase 2: Plan, then STOP

Present the plan in this shape and wait for an explicit "go ahead":

```
## <functionality>: plan
Branch: <name> (from main; PR base: main)   — or, if approved: stacked on <base> (#<n>); PR into main after #<n> merges
Depends on: <functionalities, all already merged into main, or "none">
Touches shared code: <files also changed by other open PRs, or "none">
DB: <new migration, or "none"> (timestamp later than every migration on main)
Endpoints (old → new):
| Method | Old path | New route file | Auth | Notes |
Core logic: packages/core/src/<area>/{validation,service,index}.ts → export "./<area>"
Not ported now (moves with <later functionality>): <side effects deferred>
Versions/deps: <new packages + versions, or "none">
Tests: <unit tests in core + route tests in api; edge cases list>
Verify: /verify, then /pr-check
Questions: <old bugs to keep or fix, ambiguous behaviour>
```

## Phase 3: Build (after approval)

1. Create the branch from an up-to-date `main`: `git switch main && git pull --ff-only && git switch -c <name>`. Don't base it on another unmerged branch unless the user approved a stacked branch for that base; then: `git fetch origin && git switch -c <name> origin/<base>`. If you find mid-way that you need something that isn't on `main`, stop and ask: add that piece to this branch (if it belongs to this functionality), pause until its PR merges, or (if CLAUDE.md's conditions hold) rebuild this branch stacked on it.
2. Follow the existing conventions:
   - **Business logic:** in `packages/core/src/<area>/`, with zod validation in `validation.ts`, DB work in `service.ts` and public API in `index.ts`. Add the subpath to `packages/core/package.json#exports`.
   - **Routes:** in `apps/api/app/api/.../route.ts`, wrapped with `withAuth` (or the matching wrapper), using `export const dynamic = "force-dynamic"`. Use `jsonError()` for `{ success: false, error }` bodies. **Keep status codes and error strings identical to laneta-server.**
   - **Doc comments:** each route has a JSDoc naming the old behaviour it matches and listing anything "Not ported yet".
   - **Old code:** don't copy it. Rewrite it in TypeScript and drop dead code.
   - **Errors:** no SMTP or Nodemailer. Errors go to Sentry and email goes through Resend.
3. Tests, kept next to the code (`*.test.ts`, vitest, real `laneta_test` DB via the helpers):
   - **core:** validation cases and service behaviour, including races and duplicates.
   - **api:** each route's status codes and response shape, auth failures, and a missing or banned user.
4. If the plan changes (a new file area, a new dependency or another approach), stop and ask.

## Phase 4: Finish

1. Run the **verify** skill. Everything must be green.
2. Run the **pr-check** skill: the leftover scan (part A) and the dependency check (part B, or part D for a stacked branch). If the dependency check fails, stop and report the blocker; don't push a PR that can't merge on its own.
3. Run the **build-log** skill (for a stacked branch, add a **Stacked on** row to the status table: `<base>` (#<n>)): it writes `docs/build-log/<date>-<branch>.md` (design, changelog, implementation, verification) and updates the index. Run it again after every later change to the branch (review fixes, `main` merged in), so each change gets a Changelog entry.
4. Run the **architecture** skill: it updates `docs/architecture/current-architecture.md` with what this branch adds (routes, packages, models and migrations, env vars, services, gaps against the target) and commits it on the branch. Run it again after every later change to `apps/` or `packages/`. Then re-run **build-log** so the entry records that commit.
5. Commit, with messages prefixed by the functionality (e.g. `rewards: ...`), and push with `git push -u origin <branch>`.
6. Update `MIGRATION.md`: set the status to `branch` and list the new routes. Commit it on the same branch.
7. Report briefly: what was ported, what was deferred, and test counts.
8. **Ask before opening the PR.** Include the dependency-check result. Open it with `gh pr create --base main`; the base is always `main`. A stacked branch gets no PR until its base PR is merged and `main` is merged in (pr-check part D); until then, report "stacked on #<n>, PR after it merges". Never merge. After the PR exists, put its number in the step's build-log file and the index.
9. Offer, without running them: `/api-checks <functionality>` for the Postman collection, and `/manual-test` for hands-on checks.
