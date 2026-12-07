# API load tests (k6)

Load tests for the La Neta API, written for [k6](https://grafana.com/docs/k6/).

| Test | Script | Command |
|---|---|---|
| Onboarding | `onboarding.k6.js` | `pnpm load:onboarding` |
| Watchlist | `watchlist.k6.js` | `pnpm load:watchlist` |

Shared helpers live in `lib/`: `clerk.js` (Clerk Backend API calls, paced under Clerk's rate limit, retried on 429)
and `webhook.js` (Svix-style webhook signing with WebCrypto).

## Run them

1. Install k6: `brew install k6`
2. Build and start the API (production build gives realistic numbers):
   ```sh
   pnpm build
   pnpm --filter @laneta/api start
   ```
3. In another terminal, from `apps/api`, load the env vars and run a test with a profile:
   ```sh
   set -a; . ./.env.local; set +a
   PROFILE=smoke pnpm load:onboarding
   ```
   Needs `CLERK_SECRET_KEY` (development instance) and `CLERK_WEBHOOK_SECRET` (the same values the API uses).
   To target another environment, add `BASE_URL=https://...` (its webhook secret must match).

Every test cleans up after itself: no test users are left in the database.

---

## Onboarding test

Onboarding happens **once per user**, so the test needs many users who haven't onboarded yet. It uses a pool of
Clerk test users, `laneta-load-NNN+clerk_test@example.com` (Clerk sends no email to `+clerk_test` addresses),
created on the first run and reused afterwards:

- `001`–`080`: burst users (each completes onboarding once per run)
- `101`–`110`: invalid-input users (never complete, so their requests always reach validation)

**Setup:** finds (or creates) the pool users in Clerk, resets each one in our database to "not onboarded"
(signed `user.deleted` + `user.created` webhooks, no Clerk calls), and gets a real session token per user. Clerk calls
are paced, so setup takes about 2 seconds per user.
**Teardown:** revokes the sessions and removes the pool users from our database (they stay in Clerk for the next run).

| Scenario | Requests | Expected |
|---|---|---|
| `burst` | all burst users submit valid onboarding **at the same moment** (a signup wave), then each submits again | 200 with phone normalized to E.164, then 400 "Onboarding already completed" |
| `invalid` | continuous invalid submissions: empty body, bad / missing phone, negative amount, unknown brand, unknown time zone | 400 "Validation failed" |

| Profile | Burst users | Invalid-input VUs | Duration |
|---|---|---|---|
| `smoke` | 10 | 2 | ~30 s + setup |
| `load` | 50 | ramp to 20 | ~3 min + setup |
| `spike` | 80 | jump to 50 | ~1.5 min + setup |

Thresholds (the run fails if any is broken): complete p95 < 500 ms · resubmit p95 < 300 ms · invalid p95 < 200 ms ·
**exactly one completion per burst user** (`onboarding_completed` count) · unexpected status codes < 1% · checks > 99%.

**Clerk limit:** development instances allow **100 users in total**. The pool plus existing users must stay under it,
which is why the spike burst is 80.

---

## Baseline (local, 2026-12-01)

`next start` on an Apple M5 Pro (18 cores), local PostgreSQL 19, `laneta_dev`.
Local numbers show relative performance and regressions; they are not production capacity.

| Profile | Requests | Failed | Completed | Complete avg / p95 | Resubmit p95 | Invalid p95 |
|---|---|---|---|---|---|---|
| smoke (burst 10) | 201 | 0% | 10 / 10 | 31 ms / 39 ms | 6.0 ms | 6.7 ms |
| load (burst 50) | 6,188 | 0% | 50 / 50 | 260 ms / 281 ms | 41 ms | 5.4 ms |
| spike (burst 80) | 7,732 | 0% | 80 / 80 | 223 ms / 243 ms | 55 ms | 4.1 ms |

No server errors in any run, and the database was left with no test users.

**Open finding:** when 50+ users submit onboarding at the same instant, each completion takes ~200–260 ms
(vs ~30 ms for 10). Postgres showed the API using exactly 10 connections at peak (the default `pg` pool size), so the
pool is saturated — but the 80-user burst wasn't slower than the 50-user one, so pool queueing doesn't fully explain
it yet. Still within the 500 ms threshold; worth investigating before production.

---

## Watchlist test

Uses the same pool of Clerk test users as the onboarding test:

- `001`–`040`: lifecycle users (one per VU)
- `101`–`110`: limit users (each starts with 9 selections)

**Setup:** finds (or creates) the pool users in Clerk, resets each one in our database (signed `user.deleted` + `user.created`
webhooks, which also empties their watchlists), gets a real session token per user, and gives each limit user 9 selections.
**Teardown:** revokes the sessions and removes the pool users from our database, with their watchlists. They stay in Clerk.

The test builds its own `user.created` payload with a verified email. The shared `userCreatedPayload` in `lib/webhook.js`
has no email verification, and the webhook then answers 200 without creating the user.

| Scenario | Requests | Expected |
|---|---|---|
| `lifecycle` | each VU, on its own user, repeatedly: add 3 selections, add one again with a target, list, patch the target of a selection whose name has `%` and accents, send an invalid add, delete the 3 | 201, 201 (same row, target 3), 200 with 3 upcoming items, 200 `updated: 1`, 400 `currentOdds must be a number greater than 1`, 200 |
| `limit` | every limit user, at 9 selections, sends 4 adds **at the same moment**, then lists | exactly one 201 and three 400 `Watchlist limit reached (max 10)`, and exactly 10 items |

| Profile | Lifecycle VUs | Limit users | Duration |
|---|---|---|---|
| `smoke` | 3 | 5 | ~30 s + setup |
| `load` | ramp to 20 | 10 | ~3 min + setup |
| `spike` | jump to 40 | 10 | ~1.5 min + setup |

Thresholds (the run fails if any is broken): add p95 < 300 ms · list, patch, delete and invalid p95 < 200 ms · race p95 < 500 ms ·
**exactly one winner per limit user** (`limit_race_one_winner` count) · **no user above 10 selections** (`limit_exceeded` count = 0) ·
unexpected status codes < 1% · checks > 99%.

Baseline (local, 2026-12-07, `next start`, smoke profile): 970 requests, 0% failed, 860 of 860 checks passed, 5 of 5 limit
races with exactly one winner. add p95 9.5 ms, list p95 4.7 ms, patch p95 3.9 ms, delete p95 3.3 ms, race p95 25 ms.
`load` and `spike` have not been run.
