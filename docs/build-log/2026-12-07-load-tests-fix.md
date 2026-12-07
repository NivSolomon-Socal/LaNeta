# Load tests fix: the k6 tests can be run again and again

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `load-tests-fix` |
| **PR** | [#29](https://github.com/NivSolomon-Socal/LaNeta/pull/29) → `main` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `c3627fd` load-tests-fix: make the k6 load tests repeatable |
| **Tests** | db 2, core 122, api 84 (2026-12-07); no unit tests changed |
| **Depends on** | onboarding (#20, the k6 test), user soft delete (#21), auth (#3, the Clerk webhook) |

## Why
`pnpm load:onboarding` was broken on `main`, in three ways found while running the watchlist load test:
1. The helper's `user.created` payload has no verified email. The webhook only creates users with a verified primary email, and otherwise answers 200 without creating one. The reset created no rows, so the smoke test completed 0 of 10 onboardings.
2. Pool users could be used once. A teardown sends `user.deleted`, which soft-deletes the row and keeps it, and a later `user.created` for the same Clerk id doesn't bring it back. The next run got 401 "account deleted" for those users.
3. The `invalid` scenario's body with `timeZone: "Mars/Olympus"` was valid after onboarding started dropping unknown time zones. It onboarded an "invalid" user, and every later request for that user got "already completed" (about half of the invalid checks failed).

## What we verified (2026-12-07)
- On `main`: onboarding smoke, 0 of 10 completions. With fix 1 only: 10 of 10 on a clean pool, 7 of 10 and 54% invalid checks on the next run (fixes 2 and 3 missing).
- The API log showed "no verified primary email" for the pool users, and "already existed or linked" for the users left soft-deleted by the earlier run.

## Goals
1. Onboarding smoke passes every time, run after run.
2. A leftover row from a crashed or interrupted run can't poison the next run, and when the pool is dirty the test says so.
3. An "invalid" request that turns out valid fails loudly.

## Non-goals
- The watchlist load test: it is on `watchlist` (#28), not on `main`. After both merge it needs a small change to use `run.sh` and `lib/pool.js` (see Open issues).
- Changing the API. Soft delete stays as it is.
- Remote environments: the pool's database rows can't be reset from here.

## Anti-goals
- The reset deleting anything that isn't a pool user, or running against a database that isn't local.

## Approaches
**A. Make `user.created` reactivate a soft-deleted row.** Changes the product to suit a test, and Clerk never re-sends `user.created` for a deleted id.
**B. Fresh Clerk users each run.** The dev instance holds 100 users and is at 99.
**C. Hard-delete the pool's rows in the database before and after each run (picked).** Cleanup is a test concern, so it happens at the data layer. Picked by the user on Claude's recommendation.

## Design
### Reset (`reset-pool.sh`, `pnpm load:reset`)
Deletes the rows whose email matches `^laneta-load-[0-9]{3}\+clerk_test@example\.com$` (and what they own, through the foreign keys). It refuses unless `DATABASE_URL` has host `localhost`, `127.0.0.1` or `::1`, and needs `psql`.
### Runner (`run.sh`, behind `pnpm load:<test>`)
Reset, `k6 run`, reset again, and exit with k6's status; also on Ctrl-C. With a `BASE_URL` that isn't local it skips the reset and says so.
### Pool library (`lib/pool.js`)
`setUpPoolUsers` finds or creates the Clerk users, creates each row with a signed `user.created` webhook, gets a session token and checks `GET /api/user/me` answers 200 with onboarding not completed (otherwise it stops with "run `pnpm load:reset`"). `tearDownPoolUsers` revokes the sessions and sends `user.deleted`.
### Onboarding test
Uses the library. The invalid bodies are now: empty, bad or missing phone, negative amount with a non-boolean `alerts`, unknown brand, more than 1440 minutes, unknown email preference. A new counter `invalid_users_onboarded` (checked in teardown) must be 0.

## Calls made by Claude
- The reset is a `psql` shell script, not TypeScript with `@laneta/db`: no new dependency (`tsx` is only installed for `packages/db`), and `psql` is already a prerequisite of `/verify` and `/manual-test`. (2026-12-07)
- Setup no longer sends `user.deleted` before `user.created`: on a leftover row it would have made things worse, and the precondition check reports it. (2026-12-07)

## Changelog

### 2026-12-07: PR opened
- **Why:** verify and the dependency check passed (up to date with `main`, only this step's commits). **Asked by:** the user.
- **Changed:** opened [#29](https://github.com/NivSolomon-Socal/LaNeta/pull/29) against `main`.

### 2026-12-07: first version
- **Why:** the three problems above. **Asked by:** the user, on the plan Claude proposed (this replaces the branch `webhook-helper-verified-email`, deleted before it had a PR).
- **Changed:** see Design. Before: onboarding smoke failed (0 of 10, then single-use users). After: it passes twice in a row.
- **Commits:** `c3627fd` load-tests-fix: make the k6 load tests repeatable
- **Files:** `apps/api/load-tests/{reset-pool.sh,run.sh,lib/pool.js,lib/webhook.js,onboarding.k6.js,README.md}`, `apps/api/package.json` (`load:reset`, `load:onboarding` through `run.sh`).
- **Tests:** unchanged; this is test tooling with no unit tests of its own.
- **Checked:** lint and unit tests pass. Guards: a non-local `DATABASE_URL` is refused, a missing one is reported, a remote `BASE_URL` skips the reset, an unknown test name exits 2. Onboarding smoke twice in a row, both exit 0, 89 of 89 and 87 of 87 checks, 10 of 10 completions, `invalid_users_onboarded` 0, 0% failed. The pool rows were removed after each run. Running k6 directly twice stops the second run in setup with the "run `pnpm load:reset`" message.

## Implementation
| Path | Role |
|---|---|
| `apps/api/load-tests/reset-pool.sh` | Guarded hard delete of the pool's rows |
| `apps/api/load-tests/run.sh` | Reset, test, reset |
| `apps/api/load-tests/lib/pool.js` | Pool setup and teardown shared by the tests |
| `apps/api/load-tests/lib/webhook.js` | The `user.created` payload with a verified email |
| `apps/api/load-tests/onboarding.k6.js` | Uses the library; new invalid bodies and counter |

Commits:
- `c3627fd` 2026-12-07 load-tests-fix: make the k6 load tests repeatable

## Verification
`pnpm lint` and `pnpm test` pass; onboarding smoke passes twice in a row (see the Changelog). `load` and `spike` were not run.

## Open issues & follow-ups
- **Watchlist (#28):** `watchlist.k6.js` and `load:watchlist` live on that branch. Once this merges and `watchlist` has `main` merged in, they should use `lib/pool.js` (`lowPool`, `highPool`, `setUpPoolUsers`, `tearDownPoolUsers`), run through `run.sh`, and the local `verifiedUserCreated` wrapper can go. Until then, the watchlist test has the single-use pool problem.
- The Postman collections create their own Clerk users and leave soft-deleted rows in the dev database; not changed here.
