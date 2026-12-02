# Auth: k6 load test for `/me` and the Clerk webhook

| | |
|---|---|
| **Status** | ⛔ closed, not merged |
| **Branch** | `auth-load-test` (deleted; head `bb58ebc`) |
| **PR** | [#4](https://github.com/NivSolomon-Socal/LaNeta/pull/4) → `auth` (stacked) |
| **Dates** | opened 2026-12-01 · closed 2026-12-01 |
| **Depends on** | auth (#3) |

## Goal
Get a performance baseline for the auth API before building on it.

## Specs
- k6 script with 3 concurrent scenarios:
  - signed-in `GET /api/user/me` (80%)
  - rejected tokens → 401 (10%)
  - signed `user.created` + `user.deleted` webhooks with a fake user, leaving the DB unchanged (10%)
- Profiles via `PROFILE=`: `smoke` 10 VUs/30 s · `load` up to 50 VUs/~4.5 min · `spike` 200 VUs/~1.5 min.
- Thresholds: `/me` p95 < 300 ms, rejected p95 < 100 ms, webhook p95 < 500 ms, unexpected statuses < 1%, checks > 99%.
- Setup creates a real Clerk session for a dev-instance test user and warms `/me`. Teardown revokes the session and removes the user.

## Implementation
- `apps/api/load-tests/auth.k6.js`, `apps/api/load-tests/README.md`, `load:auth` script in `apps/api/package.json`.
- Webhook signing uses WebCrypto (k6 2.x removed `k6/crypto`). Output was verified identical to Node's HMAC.
- Commit: `bb58ebc` auth: k6 load test for /me and the Clerk webhook

## Verification
Local `next start` on an Apple M5 Pro with PostgreSQL 19. All thresholds passed, 0% failed requests.

| Profile | Requests | Req/s | `/me` p95 | Rejected p95 | Webhook p95 |
|---|---|---|---|---|---|
| smoke | 624 | 19 | 6.7 ms | 3.5 ms | 12.8 ms |
| load (50 VUs) | 23,099 | 85 | 4.5 ms | 2.1 ms | 7.4 ms |
| spike (200 VUs) | 28,976 | 354 | 2.2 ms | 0.8 ms | 4.6 ms |

## Open issues & follow-ups
- Closed about 20 minutes after it opened. The reason isn't recorded in the PR.
- `auth.k6.js` is not on any current branch. The k6 approach continued in onboarding's `apps/api/load-tests/`: shared `lib/clerk.js` and `lib/webhook.js`.
