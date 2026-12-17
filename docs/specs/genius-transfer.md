# Genius postbacks: transfer plan

| | |
|---|---|
| **Branch** | `genius` (from an up-to-date `main`, no `feat/` prefix) |
| **Old code** | `laneta-server/routes/geniusWebhooks.js` (72 lines), mounted at `/api/webhooks/genius` |
| **Target** | `GET /api/webhooks/genius/signup` and `GET /api/webhooks/genius/fd` in `apps/api`, logic in `@laneta/core/rewards` |
| **Status** | Planned. Waiting for #63 and #64 to merge into `main`. |
| **Written** | 2026-12-10 |

## What Genius does

Genius is the affiliate network. It sends a GET postback when a tracked user signs up or makes a first deposit at Caliente. The postback carries the click id stored on `User.clickId` during the affiliate redirect.

- `GET /signup` credits the `caliente_signup` task (3 points).
- `GET /fd` credits the `caliente_fd` task (5 points).
- Each task is credited once per user (dedup key `<task>:<userId>`).
- The click id comes from the first of `clickid`, `clickId`, `click_id`, `cid`, `subid` that is present, trimmed.
- The server always answers 200, so Genius does not retry what cannot change.

## Why it waits

Genius calls `awardPoints`, the only writer of points (`CLAUDE.md`). `awardPoints` is in #64 (Rewards), which targets the branch of #63 (Tremendous). Neither is on `main`.

- A `genius` branch cut from `main` today cannot compile or be tested.
- It cannot be stacked: the base would be two levels deep (#64 on top of #63), and #64 does not target `main`.
- A second points writer inside Genius is not an option.

So Genius starts when #63 and #64 are merged into `main`. The Genius code was taken out of #64 on purpose, so it can be reviewed on its own (the secret is now required, and it needs its own Railway variable and Genius dashboard change).

## What already exists

- `User.clickId` (indexed) and the `caliente_signup` / `caliente_fd` task types are in the schema on `main`.
- `PATCH /api/user/tracking` sets `clickId` (on `main`). The click fallback for users without one is deferred separately in `MIGRATION.md`.
- `/api/webhooks/*` is exempt from the general rate limit in `apps/api/proxy.ts`.
- The two tasks (3 and 5 points) come from the rewards seed in #64.
- The finished, tested Genius code is saved outside the repo at `/private/tmp/claude-503/s/374664521246/scratchpad/genius-removed/` and in git at commit `0d03d49` on `origin/rewards-points-core`.

## Steps

1. **Wait for #63 and #64 to merge into `main`.** Then run `/verify` on `main` as `CLAUDE.md` requires.
2. **Create `genius` from the updated `main`.**
3. **Check the interfaces first.** Before restoring any file, confirm that `awardPoints`, `jsonError` and the `@laneta/db` client on `main` still have the signatures the saved files use. #64 may change during review.
4. **Restore the code.**
   - `packages/core/src/rewards/genius.ts` and `genius.test.ts`
   - `apps/api/lib/genius.ts`
   - `apps/api/app/api/webhooks/genius/signup/route.ts` and `fd/route.ts`
   - `apps/api/app/api/webhooks/genius/route.test.ts`
   - the `genius` export in `packages/core/src/rewards/index.ts`
   - `GENIUS_POSTBACK_SECRET` in `apps/api/.env.example`
5. **Restore one assertion** in `referrals.test.ts`: onboarding without a referral pays nobody, and the Genius postbacks pay no referrer (it was taken out of #64 with the Genius code).
6. **Compare with laneta-server.** Same answers, same `clickid` aliases, once-per-user awards, 3 and 5 points.
7. **Docs.**
   - `MIGRATION.md`: Genius row from `todo` to `branch`, with this branch name.
   - `/build-log`: a new entry for `genius`.
   - `/architecture`: the Genius route row, the rewards core row, the Genius entry under external services, and `GENIUS_POSTBACK_SECRET` under env vars in `current-architecture.md`.
8. **Verify.** `/verify` (typecheck, lint, tests) and `/pr-check`. Then ask before opening the PR into `main`. Never merge it.

## Behaviour

Kept from laneta-server:

- Both routes answer 200 for unauthorized, missing click id and no match, with the same bodies:
  - `{ success: false, error: "unauthorized" }`
  - `{ success: false, error: "clickid is required" }`
  - `{ success: true, matched: false }`
  - `{ success: true, matched: true, awarded }`
- Same paths and query parameters, so the URLs registered at Genius keep working.

Changed from laneta-server:

| Change | Why |
|---|---|
| `GENIUS_POSTBACK_SECRET` is required: unset answers 500 and awards nothing | laneta-server skipped the check when it was unset, so anyone could forge points |
| The secret is hashed, then compared in constant time | The comparison does not depend on the secret's length |
| Only `ACTIVE` users match | laneta-server could match a deleted user's row |
| The oldest user wins when two share a `clickId` | `clickId` is not unique |
| A database error answers 500 | Genius can retry; the once-per-user dedup makes a retry safe |

## Tests

15 tests, from the saved files:

- `extractClickId`: alias order, trimming, empty values.
- `creditGeniusConversion`: unknown click id, each conversion awards once with its own task and points, parallel postbacks award once, a deleted user does not match.
- Routes: secret unset gives 500 and nothing is awarded, missing `clickid`, unknown click id, signup awards `caliente_signup` once, fd awards `caliente_fd`.
- Restored `referrals.test.ts` assertion: Genius postbacks pay no referrer.

The shared `laneta_test` database was behind the migrations when the Genius code was taken out of #64 (`EmailLog.recipient` missing). Migrate it, or use a clean database, before the first full run.

## Before the postbacks go live

1. Set `GENIUS_POSTBACK_SECRET` on the Railway API service to laneta-server's value. If it is unset, both routes answer 500.
2. In the Genius dashboard, point the postback URLs at the new API: `/api/webhooks/genius/signup?secret=<secret>&clickid={clickid}` and `/api/webhooks/genius/fd?...`. Paths and query stay the same.
3. After deploy, send one test postback for each route and check the answer and the points.

Genius cannot be tried with a real postback before this switch-over.

## Out of scope

- The click fallback that gives users a `clickId` (deferred in `MIGRATION.md`).
- The `var2` / `clickId` links in email templates (they move with email and campaigns).
- The `caliente_*` task rows (they come from the rewards seed).
- Moving Genius into a sportsbook adapter. It stays at `/api/webhooks/genius`.

## Decisions

- The secret stays required (a change from laneta-server).
- The route stays at `/api/webhooks/genius`.
- `genius` is its own branch, with its own PR into `main`, after #63 and #64.
