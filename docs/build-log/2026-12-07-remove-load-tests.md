# Remove load tests: no k6 anywhere in the project

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `remove-load-tests` |
| **PR** | [#31](https://github.com/NivSolomon-Socal/LaNeta/pull/31) → `main` |
| **Dates** | started 2026-12-07 · merged 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `cb59896` remove-load-tests: remove k6 from the skills and CLAUDE.md |
| **Tests** | not re-run: no code changed, only k6 files, a package script, skills and docs; `pnpm lint` passes in 4 workspaces (2026-12-07) |
| **Depends on** | nothing |

## Why
The onboarding k6 test (added in the `onboarding` step) was broken on `main`: its `user.created` payload had no verified email, so the reset created no users and the smoke test completed 0 of 10 onboardings. Even with that fixed, its test users could be used once, because the API keeps a soft-deleted user and doesn't bring it back, and one of its "invalid" bodies had become valid. Fixing it meant a database reset script, a runner and a shared pool library, for a test that nothing in the migration needs.

## Goals
1. `main` has no broken load test, no code only the load test uses, and no skill or rule that tells Claude to build one.

## Non-goals
- A replacement. The user will take care of load tests in the future (a flexible one covering many services, before deployment).
- The Postman collections in `e2e/postman/`. They stay.

## Calls made by the user
- Drop the k6 load tests now, including the k6 part of the `/api-checks` skill; the user will take care of load tests in the future, and a flexible, service-wide one is planned before deployment (2026-12-07). The fix branch `load-tests-fix` (reset script, runner, pool library) was closed and deleted, and the k6 test of the `watchlist` step was removed from that branch.

## Changelog

### 2026-12-07: merged in #31
- **Why:** PR [#31](https://github.com/NivSolomon-Socal/LaNeta/pull/31) was merged into `main` (merge commit `876573e`, 2026-12-07 13:06 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-07: k6 removed from the skills and CLAUDE.md
- **Why:** the user asked to remove every k6 implementation from the project; the skills would otherwise still tell Claude to build k6 tests in a directory that no longer exists. **Asked by:** the user.
- **Changed:** `/api-checks` now only creates a Postman collection: its k6 section, the `[postman|k6|both]` argument and the description are gone. The k6 mentions in `/migrate` (the offer after a feature), `/pr-check` (the leftover scan) and the `/api-checks` row of `CLAUDE.md` are removed.
- **Commits:** `cb59896` remove-load-tests: remove k6 from the skills and CLAUDE.md
- **Files:** `.claude/skills/api-checks/SKILL.md`, `.claude/skills/migrate/SKILL.md`, `.claude/skills/pr-check/SKILL.md`, `CLAUDE.md`.
- **Tests:** none (docs and skills only).
- **Checked:** \`git grep -iE "k6|load-tests|load:"\` outside \`docs/build-log\` finds nothing.

### 2026-12-07: PR opened
- **Why:** the branch is up to date with `main` and holds only this step's commits. **Asked by:** the user.
- **Changed:** opened [#31](https://github.com/NivSolomon-Socal/LaNeta/pull/31) against `main`.

### 2026-12-07: first version
- **Why:** the load tests aren't needed for the migration and need upkeep. **Asked by:** the user.
- **Changed:** removed `apps/api/load-tests/` (`onboarding.k6.js`, `lib/clerk.js`, `lib/webhook.js`, `README.md`), the `load:onboarding` script and the architecture note about the k6 test.
- **Commits:** `5bd7d5f` remove-load-tests: remove the k6 load tests
- **Files:** `apps/api/load-tests/*` (deleted), `apps/api/package.json`, `docs/architecture/current-architecture.md`.
- **Tests:** unchanged (not re-run).
- **Checked:** `pnpm lint` passes in 4 workspaces. Nothing else in `apps/`, `packages/`, `docs/architecture/` or `MIGRATION.md` refers to the load tests.

## Implementation
| Path | Role |
|---|---|
| `apps/api/load-tests/` | Deleted |
| `apps/api/package.json` | `load:onboarding` removed |
| `.claude/skills/{api-checks,migrate,pr-check}/SKILL.md`, `CLAUDE.md` | k6 removed; `/api-checks` is Postman only |

Commits:
- `5bd7d5f` 2026-12-07 remove-load-tests: remove the k6 load tests
- `c160ee4` 2026-12-07 remove-load-tests: build log
- `03c69bd` 2026-12-07 remove-load-tests: build log - this step is now PR #31
- `cb59896` 2026-12-07 remove-load-tests: remove k6 from the skills and CLAUDE.md

## Verification
`pnpm lint` passes. The unit tests were not re-run: they don't use the removed files.

## Open issues & follow-ups
- The `/build-log` skill still says "load tests" in a generic list of test kinds to record. It isn't k6, so it is left as it is.
- Older build-log entries (`2026-12-01-auth-load-test.md`, `2026-12-01-onboarding.md`, `2026-12-02-redis.md`) mention the k6 tests as history and are left as they are. Other open branches still contain the old k6 files, inherited from `main`; they go away when this merges and `main` is merged into them.
