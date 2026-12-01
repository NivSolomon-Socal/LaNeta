---
name: migrate
description: Transfer one functionality (auth, onboarding, user-profile, rewards, watchlist...) from the old La Neta repos into this monorepo, end to end - map old code, plan, wait for approval, branch, implement with unit tests, verify, leftover check, commit/push, ask before PR, update MIGRATION.md. Use when the user says "migrate/transfer/port <X>", "start transferring X based on our workflow", or "go ahead with the next functionality".
argument-hint: <functionality>
---

# Migrate a functionality: $ARGUMENTS

Follow these phases in order. The rules in CLAUDE.md ("Plan first", "One branch per functionality", "Unit tests") still apply; this skill is how to apply them.

## Phase 1: Map (no approval needed)

1. Read `MIGRATION.md` for what's done, what's in flight, and what this functionality depends on.
2. Run `git status` and `git branch -a`. Note uncommitted work and which open branches this one would build on.
3. Launch the **legacy-mapper** agent with the functionality name and anything the user already said about it. Don't read the old repos file by file in the main session. Ask the agent follow-up questions with SendMessage instead.
4. Skim the new code it will touch: the relevant `packages/core/src/*`, `apps/api/lib/*` (`withAuth`, `jsonError`) and `apps/api/test/helpers.ts`.

## Phase 2: Plan, then STOP

Present the plan in this shape and wait for an explicit "go ahead":

```
## <functionality>: plan
Branch: <name> (from <base>; stacked on <branch> because <dependency>)
Endpoints (old → new):
| Method | Old path | New route file | Auth | Notes |
Core logic: packages/core/src/<area>/{validation,service,index}.ts → export "./<area>"
DB: <schema/migration changes, or "none">
Not ported now (moves with <later functionality>): <side effects deferred>
Versions/deps: <new packages + versions, or "none">
Tests: <unit tests in core + route tests in api; edge cases list>
Verify: /verify, then /pr-check
Questions: <old bugs to keep or fix, ambiguous behaviour>
```

## Phase 3: Build (after approval)

1. Create the branch. Base it on `main` unless it depends on unmerged work. Then base it on that branch, and say so in the PR body.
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
2. Run the **pr-check** skill to scan for leftovers and sync stacked branches.
3. Commit, with messages prefixed by the functionality (e.g. `rewards: ...`), and push with `git push -u origin <branch>`.
4. Update `MIGRATION.md`: set the status to `branch` and list the new routes. Commit it on the same branch.
5. Report briefly: what was ported, what was deferred, and test counts.
6. **Ask before opening the PR.** Point out stacked PRs whose base is another branch. Never merge.
7. Offer, without running them: `/api-checks <functionality>` for the Postman collection and k6 test, and `/manual-test` for hands-on checks.
