# Auth API load test (k6)

Load test for `GET /api/user/me` and `POST /api/webhooks/clerk`, written for [k6](https://grafana.com/docs/k6/).

## What it does

**Setup (once):** gets a real Clerk session token (valid 1 hour) for the development-instance test user
`laneta-postman+clerk_test@example.com`, then calls `/me` once so the user exists in the database.
**Teardown (once):** revokes the session and removes the test user from the database.

Three scenarios run at the same time, split like real traffic:

| Scenario | Share | Requests | Expected |
|---|---|---|---|
| `me` | 80% | `GET /api/user/me` with the valid token | 200, same user every time |
| `rejected` | 10% | `/me` with no / malformed / forged / Basic auth | 401 |
| `webhooks` | 10% | signed `user.created`, then `user.deleted` for a fresh fake user | 200, 200 (DB left unchanged) |

Each virtual user waits 0.25–1 s between requests, like a real client.

The `/me` fallback (user missing → fetched from Clerk) is **not** load-tested on purpose: it calls Clerk's API, which
rate-limits development instances, so it would measure Clerk, not us. It's covered by the functional tests.

## Profiles

Pick one with `PROFILE=` (default `smoke`):

| Profile | Virtual users | Duration | Use it to |
|---|---|---|---|
| `smoke` | 10 | 30 s | check the script and the API work |
| `load` | ramp to 50, hold | ~4.5 min | normal expected load |
| `spike` | jump to 200, hold | ~1.5 min | sudden traffic burst |

## Thresholds (the run fails if any is broken)

- `/me` p95 < 300 ms
- rejected-token p95 < 100 ms
- webhook p95 < 500 ms
- unexpected status codes < 1%
- checks passing > 99%

## Run it

1. Install k6: `brew install k6`
2. Build and start the API (production build gives realistic numbers):
   ```sh
   pnpm build
   pnpm --filter @laneta/api start
   ```
3. In another terminal, from `apps/api`, load the env vars and run a profile:
   ```sh
   set -a; . ./.env.local; set +a
   PROFILE=smoke pnpm load:auth
   ```
   Needs `CLERK_SECRET_KEY` and `CLERK_WEBHOOK_SECRET` (the same values the API uses).
   To target another environment, add `BASE_URL=https://...` (its webhook secret must match).

## Baseline (local, 2026-12-01)

`next start` on an Apple M5 Pro (18 cores), local PostgreSQL 19, `laneta_dev`.
Local numbers show relative performance and regressions; they are not production capacity.

| Profile | Requests | Req/s | Failed | `/me` p95 | Rejected p95 | Webhook p95 |
|---|---|---|---|---|---|---|
| smoke | 624 | 19 | 0% | 6.7 ms | 3.5 ms | 12.8 ms |
| load (50 VUs) | 23,099 | 85 | 0% | 4.5 ms | 2.1 ms | 7.4 ms |
| spike (200 VUs) | 28,976 | 354 | 0% | 2.2 ms | 0.8 ms | 4.6 ms |

No server errors in any run, and the database was left with no test users.
