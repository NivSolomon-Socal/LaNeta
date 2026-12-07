# Remove load tests: drop the k6 tests until a service-wide one is built

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `remove-load-tests` |
| **PR** | [#31](https://github.com/NivSolomon-Socal/LaNeta/pull/31) → `main` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `5bd7d5f` remove-load-tests: remove the k6 load tests |
| **Tests** | not re-run: no code changed, only k6 files, a package script and docs; `pnpm lint` passes in 4 workspaces (2026-12-07) |
| **Depends on** | nothing |

## Why
The onboarding k6 test (added in the `onboarding` step) was broken on `main`: its `user.created` payload had no verified email, so the reset created no users and the smoke test completed 0 of 10 onboardings. Even with that fixed, its test users could be used once, because the API keeps a soft-deleted user and doesn't bring it back, and one of its "invalid" bodies had become valid. Fixing it meant a database reset script, a runner and a shared pool library, for a test that nothing in the migration needs.

## Goals
1. `main` has no broken load test and no code only the load test uses.

## Non-goals
- A replacement. Before deployment, a flexible load test that covers many services will be built (the user's decision).
- The Postman collections in `e2e/postman/`. They stay.

## Calls made by the user
- Drop the k6 load tests now and build a flexible, service-wide one before deployment (2026-12-07). The fix branch `load-tests-fix` (reset script, runner, pool library) was closed and deleted, and the k6 test of the `watchlist` step was removed from that branch.

## Changelog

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

Commits:
- `5bd7d5f` 2026-12-07 remove-load-tests: remove the k6 load tests

## Verification
`pnpm lint` passes. The unit tests were not re-run: they don't use the removed files.

## Open issues & follow-ups
- `CLAUDE.md` (the `/api-checks` row) and `.claude/skills/api-checks/SKILL.md` (its "k6 load test" section) still describe the k6 pattern that no longer exists. Update them, or replace them when the service-wide load test is built.
- Older build-log entries (`2026-12-01-auth-load-test.md`, `2026-12-01-onboarding.md`, `2026-12-02-redis.md`) mention the k6 tests as history and are left as they are.
