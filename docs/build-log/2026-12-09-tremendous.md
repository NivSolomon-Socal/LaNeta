# Tremendous: gift-card payouts for reward claims (core, webhook, admin routes, delivered email)

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `tremendous` (created from `tremendous-core`, which holds the core's first commits and stays until the user decides to delete it) |
| **PR** | [#62](https://github.com/NivSolomon-Socal/LaNeta/pull/62) → `main`, ready for review (was a draft → `rewards-points-core` until 2026-12-09) |
| **Dates** | started 2026-12-09 |
| **Last updated** | 2026-12-13 |
| **Last logged commit** | `673cb69` revert-tremendous: merge main in (comments #57) |
| **Tests** | db 2, redis 40, sports 269, worker 104, core 775, api 522, all passing (2026-12-13, after merging `main` at `107e207`) |
| **Depends on** | db-changes (`TremendousOrder`, `TremendousWebhookEvent`), users (soft delete), email (Resend sender): all on `main`. In production, claims come from rewards-points-core's claim route (#32); the code doesn't need it |
| **Stacked on** | was stacked on `rewards-points-core` (#32); rebuilt on `main` 2026-12-09 |

## Why
When a player claims a reward station, an admin approves it and a gift card is paid out through Tremendous. In laneta-server this is `services/tremendous/*` (about 1,100 lines), and it had gaps: a missed webhook recovered by the sync job left the station unfulfilled and sent no email; late webhook events could move an order backwards; a dead order blocked a new claim; the webhook route answered 200 before storing the event. This step ports the whole feature to one branch: the logic in `@laneta/core/tremendous` with those fixed, `POST /api/webhooks/tremendous`, the 11 Tremendous admin routes, the "reward delivered" email, and the stuck-order sweep as a function. The cron job and the socket events wait for `apps/worker` (PR #34, not merged).

## What we verified (2026-12-09)
Read in laneta-server (through a read-only mapping agent, then spot-checked against `schema.prisma`):
- The old code never debits points: a station is a threshold, and a claim is a `UserStation` status. `rejectClaim` therefore has nothing to refund. The user decided to keep it that way for now.
- `amount` is whole MXN, equal to `station.pointsRequired`, sent to Tremendous as `denomination` (not cents).
- Tremendous orders carry our `external_id`, so retries and double clicks can't pay twice; approval is idempotent.
- The order payload has `external_id`, so a webhook that beats our own "save the real order id" step can still be matched.
- `TremendousOrder.amount` is an `Int`; points are now `Decimal(12,2)`.

## Goals
1. Create, approve-send, reject, sync and manually close a Tremendous order for a claimed station, with the same Tremendous requests as laneta-server.
2. One function changes an order's status, so a webhook, a sync, a create, an approval, a rejection and a manual close have the same effects on the order and the station.
3. Webhook events are stored first and can be replayed; a replay or a repeated event has no second effect.
4. Receive Tremendous's signed webhook, and let admins approve, reject, resync, close by hand and inspect orders, with the same status codes as laneta-server.
5. Email the player once when Tremendous delivers, however the delivery was found (webhook, sync, sweep, replay).
6. All of it is covered by unit tests with Tremendous mocked and the real test database.

## Non-goals
- The 30-minute cron job that calls `runStuckOrderSweep`, and the socket events (`tremendous:order:updated`, `rewards:claim_fulfilled`, `rewards:claim_rejected`, `rewards:claim_failed`): they need the Socket.io server and the cron runner in `apps/worker` (PR #34). Follow-up branch after #34 merges.
- The audit log entry for each admin action (`logAdminAction` in laneta-server): comes with admin-core (PR #33).
- The other admin rewards routes (tasks, stations, claims list, social claims, post submissions, bonus, stats, users): the "Admin rewards" row of `MIGRATION.md`.
- Debiting points on a claim or refunding on reject: waiting for the user.

## Anti-goals
- An order must never be paid twice for one claim (external id persisted before the call; one order per station; tested with parallel calls).
- A final order status (`delivered`, `canceled`, `order_failed`) must never change (`canTransition`, tested).
- No Tremendous response body or API key in logs.
- The player is never emailed twice for one order, and never for an order an admin closed by hand (`notifyOrderChange`, idempotency key `reward_delivered:<orderId>`; tested).
- A bad signature or a missing secret must never reach the handler (401 / 500; tested). A database error must never be answered 200 (500, tested).
- Admin payout actions must not run while `TREMENDOUS_ENABLED` isn't exactly `true`; mark-delivered and the reads must (tested).
- No database transaction or lock held across a network call to Tremendous (the balance check and the Tremendous calls run outside; tested by design, see "Design").
- A rejection must never touch a station that isn't `claimed`.

## Design
### Config (`config.ts`)
Read on every call. `TREMENDOUS_ENABLED` is on only when exactly `"true"`. Required to call Tremendous: `TREMENDOUS_API_KEY`, `TREMENDOUS_FUNDING_SOURCE_ID`, `TREMENDOUS_CAMPAIGN_ID`; a missing one is a 500 naming it. Optional: `TREMENDOUS_BASE_URL`, `TREMENDOUS_DELIVERY_METHOD` (`EMAIL`), `TREMENDOUS_LOW_BALANCE_CENTS` (100000), `TREMENDOUS_MAX_AMOUNT` (10000). `TREMENDOUS_WEBHOOK_SECRET` is required by `getWebhookSecret()`.
Changed from laneta-server: with `NODE_ENV=production` the base URL must be set (laneta-server defaulted to the sandbox everywhere).

### Client (`client.ts`)
`fetch` with a 15 s timeout and up to 3 attempts, waiting 0.5 s then 1 s. Network errors, 429 and 5xx are retried; every other 4xx is final. Errors read `errors.message`, `error.message`, `error` or `message`. Logs the status and message only (laneta-server logged whole bodies).

### Status changes (`status.ts`, `mappers.ts`)
`applyOrderStatus(tx, orderId, next, extras)` locks the order row, checks `canTransition(current, next)`, and updates the order and its `UserStation` in the caller's transaction:
- `delivered`: order `deliveredAt`; station `fulfilled`.
- `canceled` / `order_failed`: station back to `available` (claim time cleared, rejection reason saved); the order is detached (`userStationId` null) so the player can claim again.
- `delivery_failed` / `flagged`: nothing else changes; an admin decides.
- Allowed moves: `creating` → anything; `pending_approval` → anything but `creating`; `approved` → delivered, failed, canceled, flagged; `flagged` → anything after approval; `delivery_failed` → `delivered` or `canceled`; `delivered`, `canceled`, `order_failed` → nothing.
It returns `{ order, previousStatus, changed, claim }`: callers send sockets and emails only when `changed` is true.

### Orders (`orders.ts`)
- `createOrderForClaim(userStationId, adminId)`: 404 unknown, 400 unless `claimed`; returns an order already past `creating` unchanged. Otherwise: amount = points rounded up to whole pesos, 1 to `TREMENDOUS_MAX_AMOUNT`; balance check (before any lock); under a lock on the station, insert the order as `creating` with `pending:<externalId>` as its Tremendous id; `POST /orders` with `external_id`; save the answer through `applyOrderStatus` (`pending_approval`, or `approved` when no approval step). A failure leaves the row `creating` and the next try reuses its external id (402 stays 402, otherwise 502).
- `approveSend`: `POST /order_approvals/:id/approve` for a `pending_approval` order, then `approved` with who and when.
- `rejectClaim(userStationId, adminId, reason)`: best-effort `POST /order_approvals/:id/reject`, then, under a lock, cancel the order and free the station. Only a `claimed` station, and an order that is `pending_approval` or `delivery_failed`.
- `syncOrderStatus(tremendousOrderId)`: `GET /orders/:id`, applied like a webhook (stores `rawCreateResponse` and the failure reason).
- `markDeliveredManually`: from `approved`, `delivery_failed` or `flagged`, with a reason; records who and when; fulfils the station in the same transaction.
- `getBalance` (60 s cache), `ensureSufficientBalance` (amount + 5%; 402; skipped when the lookup fails, the currency is unknown, or it isn't MXN (a USD funding source paying MXN rewards: Tremendous converts and refuses with 402 if funds are short)), `findStuckOrders`, `decorateOrder`, `getOrderForClaim`, `updateAdminNotes`.

### Webhooks (`webhook.ts`)
- `verifyWebhookSignature(rawBody, header)`: `sha256=` + HMAC-SHA256, constant-time compare; 500 when no secret is configured.
- `handleWebhookEvent(payload)`: reads the real event shape (`payload.meta` and `payload.resource`; also the older `payload.order` / `payload.reward`), finds the order by Tremendous order id, reward id or external id (and fills in the real ids over a `pending:` one), maps the event (an `ORDERS.CREATED` by the state of the order it carries), applies it. Unknown orders and untracked events change nothing.
- `recordAndProcessWebhook`: stores the event first (a storage error is thrown, so the route can answer 500 and Tremendous retries), then processes it. A processed event id is a `duplicate`; one stored but not finished is processed again when retried.
- `replayWebhookEvent(id)`: 404 unknown, 500 when it fails again; an event that already took effect changes nothing.

### Webhook route (`apps/api/app/api/webhooks/tremendous/route.ts`)
`POST /api/webhooks/tremendous`, not rate limited (all webhooks are exempt in `proxy.ts`). 500 `Webhook secret not configured`; 401 `invalid signature`; 400 `malformed body`; 200 `{ received: true }`, or `{ received: true, skipped: "duplicate" }` for an event already processed. The event is stored and applied before answering; a storage error or a handler failure is 500 `Webhook handling failed`, so Tremendous retries and the unfinished event is processed again. After an applied change, `notifyOrderChange` sends the delivered email.

### Admin routes (`apps/api/app/api/admin/rewards/**`, `lib/tremendous-admin.ts`)
All need `admin` or `superadmin`. Gated = 503 `{ error: "Tremendous integration is currently disabled", code: "tremendous_disabled" }` unless `TREMENDOUS_ENABLED` is exactly `true` (read per request). Limited = the sensitive policy, 10 a minute, counted per admin. `:id` is the claim (a `UserStation`).
| Method and path | Limited | Gated | Core call |
|---|---|---|---|
| `POST /claims/:id/approve-claim` | yes | yes | `createOrderForClaim` |
| `POST /claims/:id/approve-send` | yes | yes | `approveSend` |
| `POST /claims/:id/reject` `{ reason? }` | yes | yes | `rejectClaim` |
| `GET /claims/:id/order` | no | no | `getOrderForClaim` |
| `PATCH /claims/:id/notes` `{ notes }` | yes | no | `updateAdminNotes` |
| `POST /claims/:id/mark-delivered` `{ reason }` | yes | no (on purpose) | `markDeliveredManually` |
| `POST /claims/:id/resync` | yes | yes | `syncOrderStatus` + `notifyOrderChange` |
| `GET /stuck-orders` | no | no | `findStuckOrders` |
| `GET /webhook-events?status=failed\|processed\|pending` | no | no | `listWebhookEvents` |
| `POST /webhook-events/:id/replay` | yes | yes | `replayWebhookEvent` + `notifyOrderChange` |
| `GET /tremendous/balance` | no | no | `getBalance` |
Errors: a `TremendousError` answers with its status, `{ success: false, error }` and Tremendous's body as `details`; anything else is 500 `Internal server error` (laneta-server sent the raw message, as 400 by default). Bodies that aren't JSON are 400 `Invalid JSON`; no body is fine.

### Delivered email and sweep (`packages/core`)
- `sendRewardDeliveredEmail` (`email/reward-delivered.ts`): same Spanish copy and markup as laneta-server, subject `Tu recompensa está en camino` (the old subject had the HTML entity `est&aacute;`, which showed literally), `EmailLog` queued → sent or failed, the welcome email's retries, idempotency key `reward_delivered:<orderId>`, never throws. Sent directly through Resend: laneta-server used the BullMQ email queue, which isn't on `main` yet (PR #56, stacked on #34).
- `notifyOrderChange(outcome)`: emails only when the status changed to `delivered` through Tremendous (webhook, sync, sweep, replay), not for a hand-closed order.
- `runStuckOrderSweep()`: nothing unless enabled; re-syncs each stuck order like a webhook, skips `creating` orders, counts corrected and failed, one failure doesn't stop the rest. No cron yet.

### Deliberate changes from laneta-server
| # | Before | Now |
|---|---|---|
| 1 | Sync only wrote the status | Sync, webhook, manual close share `applyOrderStatus` (fulfils the station) |
| 2 | Any event applied last | Allowed moves only; final states stay |
| 3 | Order and station written separately | One transaction |
| 4 | Cancel left the order attached; a failed order left the station claimed forever | Cancel and `order_failed` free the station; a failed delivery can be rejected |
| 5 | Balance call inside the order transaction (up to about 47 s) | Before the lock |
| 6 | Balance currency assumed USD | The currency is read; if it isn't MXN (or unknown) the check is skipped and Tremendous decides |
| 7 | Manual close allowed `creating` and `pending_approval` | Only `approved`, `delivery_failed`, `flagged` |
| 8 | Reject flipped any station to available (even fulfilled) | Only `claimed` |
| 9 | Replay re-sent emails and sockets | `changed` is false when nothing moved |
| 10 | Webhook route answered 200 before storing | Event stored first, error thrown; retried events finish processing |
| 11 | Amount: any positive number | Whole pesos from 1 to the maximum, points rounded up |
| 12 | axios, logged response bodies | `fetch`, status and message only |
| 13 | A webhook before the real id was saved found nothing | Matched by external id |
| 14 | Sync and sweep found a delivery but sent no email | Every path that finds a delivery emails once |
| 15 | Webhook route answered 200 before storing, so a database error lost the event | Stored first, 500 on error |
| 16 | Errors were the raw message, 400 by default | Typed errors keep their status; unexpected ones are 500 |
| 17 | Delivered-email subject had a literal HTML entity | Plain `está` |

## Ops, in order
1. Nothing to run in this branch: no migration, no route, no cron.
2. Set `TREMENDOUS_API_KEY`, `_FUNDING_SOURCE_ID`, `_CAMPAIGN_ID`, `_WEBHOOK_SECRET`, `_BASE_URL` (production), and `TREMENDOUS_ENABLED=true` when payouts should run. Also `UNSUBSCRIBE_SECRET` and `RESEND_API_KEY` (already needed by the email step).
3. In Tremendous (Developers → Webhooks): point a webhook at `/api/webhooks/tremendous`, use its signing secret as `TREMENDOUS_WEBHOOK_SECRET`.
4. The funding source may be in USD: rewards are ordered in MXN and Tremendous converts. The balance check only runs when the funding source is in MXN.

## Calls made by Claude
- 1 point = 1 MXN, rounded up to a whole peso (the user agreed on 2026-12-09).
- A failed-delivery order can be rejected (it was a dead end before) (2026-12-09).
- Core returns results with `changed` and `claim`; `notifyOrderChange` sends the email, and sockets are left for the worker (2026-12-09).
- The delivered email is sent directly through Resend, not queued, because the email queue isn't on `main` (2026-12-09).
- Webhook events that finish with a handler error also answer 500, so Tremendous retries them (2026-12-09).
- The audit log is left out until admin-core lands (2026-12-09).
- A single `tremendous` branch instead of three (core, webhook and admin, cron); the worker pieces follow after #34 (the user chose this, 2026-12-09). It was stacked on #32 at first; the user had it rebuilt on `main` the same day.
- On `main`: a local `Tx` alias and an inline points format in the `reject` route instead of rewards' `Tx` and `formatClaim` (about 10 duplicated lines, to fold back into #32's once both are on `main`); test helpers that reuse the 100-point station or create it with the rewards seed's exact values (2026-12-09).
- `fetch` instead of axios, to add no dependency (2026-12-09).
- The retry delays stay 0.5 s and 1 s as in laneta-server (2026-12-09).

## Changelog
### 2026-12-10: audit entries for the 7 Tremendous admin writes
- **Why:** laneta-server's `adminRewards.js` calls `logAdminAction` on each of them; the entries were "not ported yet". Taken from branch `admin-rewards` (its audit commit), which is being retired: the entries live with the routes here, and the AuditLog write comes with `admin` (#68), which merges after this PR and #64. **Asked by:** the user.
- **Changed:** `lib/tremendous-admin.ts`: `adminRoute` hands each handler `audit(action)`; it calls `tremendousAdminAudit.write`, a no-op until #68 sets it to `recordAdminAction`; a failing write is logged and never fails a payout that went through. Routes: approve-claim (`rewards.claim.approve_claim`: order id, amount, currency), approve-send, reject (reason, order id), notes (`notes_update`: length only), mark-delivered (`manual_delivered`: reason), resync (new status), replay (`rewards.webhook.replay`: event type and id). New `audit.test.ts` (4 tests).

### 2026-12-09: #62 ready for review
- **Why:** rebuilt on `main` and checked on its own, on an empty database and merged together with #32. **Asked by:** the user.
- **Changed:** #62 is no longer a draft. No code change.

### 2026-12-09: rebuilt on `main` (no longer stacked on #32)
- **Why:** the code needs nothing from #32 except a type, one format helper and test helpers, so it can be reviewed and merged on its own. **Asked by:** the user ("move tremendous to main", then option A: decouple).
- **Changed:** the 17 own commits cherry-picked onto `main` (`fcaec38`); the merge of `rewards-points-core` dropped. Code: `tremendous/tx.ts` (local `Tx`), own test helpers in `tremendous/test-utils.ts` (users; the 100-point station reused or created with the seed's values), the `reject` route formats the claim's points itself. Shared docs rebuilt from `main`'s versions plus the Tremendous parts (the cherry-picks had carried #32's rewards docs along). Status table, Calls and Open issues updated. PR #62 retargeted to `main`.
- **Commits:** old → new hashes after the cherry-pick:
  - `8d1af52` → `c483cba`
  - `cd1f241` → `6c33e64`
  - `fe1290d` → `e2eecd2`
  - `bcdf186` → `39ff0e9`
  - `1772979` → `30dc112`
  - `fb3179b` → `7b14666`
  - `6093926` → `a55e87c`
  - `871d701` → `57351df`
  - `e3f6ce7` → `a4266d0`
  - `bf8ad3a` → `a44812f`
  - `c0fc7f7` → `f250589`
  - `6c1501e` → `5731c4d`
  - `2c19ba8` → `480020e`
  - `35d78fb` → `27eafb6`
  - `af042ed` → `507c0d3`
  - `0dbf357` → `97f3f6a`
  - `bdb7257` → `c7658fd`
  - new: `e2ba71d` tremendous: build on main without the rewards branch; `f04cafb` tremendous: architecture, MIGRATION.md and build-log index - on main, not stacked
- **Tests:** on `main`: db 2, redis 38, core 425, api 313 (before, on #32: core 582, api 364, which included #32's own tests). The Tremendous core (149) and route (59) tests also pass on a fresh empty database (`laneta_test_tremendous_fresh`, dropped after).
- **Checked:** type-check (5 workspaces), all tests, build: all pass. The code files are identical to the stacked branch's apart from the four decoupling edits.

### 2026-12-09: rewards-points-core merged in (admin rewards)
- **Why:** #32 moved on while this branch was in review (the 14 other admin rewards routes, `email_reply` turned off, a feedback description fix), so the review PR showed a conflict. **Asked by:** the user ("go ahead", merging #32 into this branch).
- **Changed:** nothing in this step's code. Conflicts only in `MIGRATION.md` (the Admin rewards row: 14 routes on #32 plus the 11 payout routes here; the Schedulers row: daily stats removal plus the sweep note) and the architecture doc (both sides kept; 32 models, 25 enums, 34 migrations). The merged branch has all 25 admin rewards routes; the file paths didn't overlap, so no code conflicts. Not done: using #32's `noopRewardsAudit` hook in the payout routes (the user hasn't decided).
- **Commits:** `d811860` Merge origin/rewards-points-core into tremendous
- **Tests:** core 547 → 582 and api 355 → 364 (the tests that came from #32).
- **Checked:** `pnpm -r lint`, `pnpm -r test` (db 2, redis 38, core 582, api 364) and `next build` (all 25 admin rewards routes listed) pass.

### 2026-12-09: draft PR opened for review
- **Why:** the user asked for the branch to be reviewed against #32. **Asked by:** the user.
- **Changed:** nothing in the code. A draft PR with base `rewards-points-core` (the same arrangement as the rewards-social review PR); it is never merged into the base. GitHub shows it as conflicting because #32 moved on (admin rewards, `email_reply` off): the conflicts are in `MIGRATION.md`, the architecture doc and the build-log index only, resolved when `main` is merged in after #32 merges.
- **Commits:** the PR number was added to this file and the index.

### 2026-12-09: real sandbox run; the webhook handler reads Tremendous's real payload shape
- **Why:** the user supplied a sandbox key, so the feature ran against the real Tremendous sandbox for the first time (local API, ngrok, a webhook registered through the API, a Clerk-authenticated admin). The real events differ from what the first version assumed. **Asked by:** the user.
- **Found:** Tremendous sends `{ uuid, event, payload: { meta, resource: { id, type } }, created_utc }`: the order is under `payload.meta`, not `payload.order`; the event id is `uuid`; a `REWARDS.*` event has an empty `meta` and only the `resource` id. The first version matched real events only by luck (the resource fallback). Also: this sandbox account has no approval step, so orders are created already `EXECUTED`, and `ORDERS.CREATED` still fired, which the first version would have turned into `pending_approval` if it won a race with our own save.
- **Changed:** `handleWebhookEvent` reads the order from `payload.meta` for an `orders` resource and the reward from it for a `rewards` resource (matching by order id, reward id or external id; the first reward id of an order event fills in `tremendousRewardId`); `webhookEventId` uses `uuid`; an `ORDERS.CREATED` takes its state from the order in the event; the order statuses `PENDING APPROVAL` and `PENDING INTERNAL PAYMENT APPROVAL` map to `pending_approval`. Design: Webhooks.
- **Commits:**
  - `2c19ba8` tremendous: read the real webhook payload shape (payload.meta, resource, uuid)
  - `35d78fb` tremendous: build log and architecture - real sandbox run, real payload shape
- **Tests:** core 541 → 547 (real-payload cases in `webhook.test.ts`: uuid id, external-id match and ids filled in before our save, executed order is approved, approval-needed order, a late `ORDERS.CREATED`, empty-meta delivery by reward id; mappers 2); api 354 → 355 (a webhook in the real shape through the route).
- **Checked:** lint and all tests (db 2, redis 38, core 547, api 355); the live run below.

### 2026-12-09: balance check skipped for a funding source in another currency
- **Why:** the first look at the real sandbox showed its funding source is in USD (balance 100,000) and its campaign orders MXN rewards, which Tremendous converts. The earlier check refused any non-MXN balance with a 500, so approve-claim could never have worked there. **Asked by:** found while preparing the sandbox test; the user approved the fix.
- **Changed:** `ensureSufficientBalance` logs a warning and skips the comparison when the balance currency isn't MXN; Tremendous answers 402 itself if funds are short. The balance route still reports the real currency. Design rewritten: Orders, deliberate changes (row 6), Ops (4).
- **Commits:** `bf8ad3a` tremendous: balance check skipped for a non-MXN funding source
- **Files:** `packages/core/src/tremendous/orders.ts`, `orders.test.ts`, the architecture doc.
- **Tests:** core `orders.test.ts`: the "another currency" case now expects the check to be skipped, with a warning. core `src/tremendous` 134 pass.
- **Checked:** `pnpm -r lint` clean.

### 2026-12-09: webhook route, admin routes, delivered email, sweep (new branch `tremendous`, from `tremendous-core`)
- **Why:** the user asked for one `tremendous` branch with the whole feature, and a dev branch to test it. **Asked by:** the user. The worker (#34) isn't merged, so the cron and the socket events stay out (the user chose this).
- **Changed:** `POST /api/webhooks/tremendous`; 11 admin routes under `/api/admin/rewards`; `sendRewardDeliveredEmail`, `notifyOrderChange`, `runStuckOrderSweep`, `listWebhookEvents` in core; Tremendous variables in `apps/api/.env.example`. Design rewritten: Webhook route, Admin routes, Delivered email and sweep.
- **Commits:**
  - `fb3179b` tremendous: webhook route, 11 admin routes, delivered email, stuck-order sweep
  - `6093926` tremendous: architecture - webhook route, admin routes, delivered email
  - `871d701` tremendous: MIGRATION.md - webhook and 11 admin routes on the branch
- **Files:** `apps/api/app/api/webhooks/tremendous/route.ts`, `apps/api/app/api/admin/rewards/**`, `apps/api/lib/tremendous-admin.ts`, `packages/core/src/email/reward-delivered.ts`, `packages/core/src/tremendous/{notify,sweep}.ts`, `apps/api/.env.example`.
- **Tests:** core 523 → 540 (email 8, notify 4, sweep 4, listWebhookEvents 1); api 296 → 354 (webhook route 10, admin routes 48).
- **Checked:** `pnpm -r lint` and `pnpm -r test` twice, green; `next build` lists the new routes.

### 2026-12-09: core (first version, as `tremendous-core`)
- **Why:** the Tremendous payout logic is the next piece of rewards; the user asked for it and approved the plan, the fixes to every bug found, and keeping the old points logic. **Asked by:** the user.
- **Changed:** new `@laneta/core/tremendous` subpath (config, client, mappers, status, orders, webhook).
- **Commits:**
  - `8d1af52` tremendous-core: @laneta/core/tremendous - client, order service, webhook handling
  - `fe1290d` tremendous-core: architecture - @laneta/core/tremendous
  - `bcdf186` tremendous-core: MIGRATION.md - Tremendous core on the branch
- **Files:** `packages/core/src/tremendous/*` (new), `packages/core/package.json` (export `./tremendous`), `docs/architecture/current-architecture.md` (core row, env vars, diagram), `MIGRATION.md` (Tremendous webhook, admin rewards and scheduler rows).
- **Tests:** core 398 → 523 (125 new in `src/tremendous`: mappers 30, client 15, orders 53, webhook 27); api 296 unchanged.
- **Checked:** `pnpm lint` and `pnpm test` in every workspace, green (2026-12-09).

### 2026-12-13: `main` merged in (sports #10)
- **What:** `origin/main` (`37269e8`, sports #10) merged into the branch. **Who asked:** the user ("update main version & resolve conflicts in all of the branches").
- **Conflicts:** `apps/api/.env.example` (sports and Tremendous blocks both kept), `docs/architecture/current-architecture.md` (sports and Tremendous rows combined). After the merge, 7 `core` tests failed: `main` dropped `EmailLog.recipient` (migration `20261210100000_remove_email_log_recipient`), and `sendRewardDeliveredEmail` still wrote it; `707b940` removes the field from the log row and from the test, as `main` did for its emails.
- **Commits:** `0234e1d` (merge), `707b940` (fix).
- **Checked:** `pnpm lint`, `test`, `build` for the whole repo: db 2, redis 38, sports 269, core 454, api 445, all passing.

### 2026-12-13: `main` merged in again (worker #34, watchlist #28); admin parity fixes
- **What:** `origin/main` (`4c64f0f`) merged in (`ee9a3db`), bringing `apps/worker` and `@laneta/core/realtime`. Conflicts in `packages/core/package.json` (both export lists), `MIGRATION.md` and the architecture doc (rows combined). Then the gaps a check against the old admin app (`laneta-admin-main`) found. **Who asked:** the user ("merge the last main version into 63 & 64 and then make the relevant changes").
- **Balance (`114ec51`):** `GET /api/admin/rewards/tremendous/balance` answers `currency: "USD"` when Tremendous omits it, as laneta-server did; the admin app's balance widget formats with `Intl` currency and threw on null, crashing the Rewards page. Core's `getBalance` keeps null, so `ensureSufficientBalance` still skips the check for an unknown currency.
- **Admin socket event (`cfbe5dc`):** `notifyOrderChange` sends `tremendous:order:updated` `{ userStationId, tremendousOrderId, status }` to the admin room on every change (webhook, replay, resync, sweep). approve-claim, approve-send and mark-delivered now pass their outcome to it; reject sends `{ ..., status: "rejected" }` through `emitOrderUpdated`, laneta-server's payload. Resync and the sweep didn't send it in laneta-server. approve-claim's audit `amount` is a number again.
- **Sweep (`8b38007`):** `apps/worker` registry schedules `tremendousStuckOrdersJob({ sweep: runStuckOrderSweep })` every 30 minutes; each run does nothing while `TREMENDOUS_ENABLED` isn't `true`.
- **Not here:** the audit rows (`tremendousAdminAudit.write` stays a no-op): `admin` #68 wires it to `adminAuditWriter` after this branch is on `main` (user's decision, 2026-12-13). The player socket events (`rewards:claim_*`).
- **Tests:** core +4 (`notify.test.ts`: event on every change, not when unchanged, detached order), api +7 (`tremendous.test.ts`: event per admin action, none when refused or unchanged; balance without currency), worker +1 (`registry.test.ts`). `pnpm lint`, `test`, `build` ✅.

### 2026-12-13: `main` merged in (comments #57)
- **What:** `origin/main` (`107e207`) merged in (`673cb69`). **Who asked:** the user ("resolve conflicts").
- **Conflicts:** `apps/worker/src/jobs/registry.ts` (only the header comment: the moderation consumer and the stuck-order sweep are both registered now, so neither is listed as "still in laneta-server"; the code lines merged cleanly) and the architecture doc (rows combined).
- **Checked:** `pnpm lint`, `test`, `build` ✅ (core 775, api 522, worker 104).

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/tremendous/config.ts` | Env settings and the enabled switch |
| `packages/core/src/tremendous/client.ts` | fetch client with retries |
| `packages/core/src/tremendous/mappers.ts` | Event and payload to status, display fields, stale check, allowed moves |
| `packages/core/src/tremendous/status.ts` | `applyOrderStatus` |
| `packages/core/src/tremendous/orders.ts` | Order service, balance, stuck orders |
| `packages/core/src/tremendous/webhook.ts` | Signature, event handling, record and replay |
| `packages/core/src/tremendous/notify.ts`, `sweep.ts` | Email after a change, the stuck-order sweep |
| `packages/core/src/email/reward-delivered.ts` | The delivered email |
| `apps/api/app/api/webhooks/tremendous/route.ts` | Webhook route |
| `apps/api/app/api/admin/rewards/**/route.ts`, `apps/api/lib/tremendous-admin.ts` | Admin routes and their wrapper |
| `packages/core/src/tremendous/*.test.ts`, `test-utils.ts`, `apps/api/test/tremendous.ts`, route tests | Tests |
| `0234e1d` | Merge of `main` (sports #10): conflict resolution |
| `707b940` | `reward-delivered.ts`: no `recipient` in the `EmailLog` row (column dropped on `main`) |
- Commits, oldest first:
  - `c483cba` 2026-12-09 tremendous-core: @laneta/core/tremendous - client, order service, webhook handling
  - `6c33e64` 2026-12-09 tremendous-core: build log - first version
  - `e2eecd2` 2026-12-09 tremendous-core: architecture - @laneta/core/tremendous
  - `39ff0e9` 2026-12-09 tremendous-core: MIGRATION.md - Tremendous core on the branch
  - `30dc112` 2026-12-09 tremendous-core: build log - architecture and tracker commits recorded
  - `7b14666` 2026-12-09 tremendous: webhook route, 11 admin routes, delivered email, stuck-order sweep
  - `a55e87c` 2026-12-09 tremendous: architecture - webhook route, admin routes, delivered email
  - `57351df` 2026-12-09 tremendous: MIGRATION.md - webhook and 11 admin routes on the branch
  - `a4266d0` 2026-12-09 tremendous: build log - webhook route, admin routes, delivered email
  - `a44812f` 2026-12-09 tremendous: balance check skipped for a non-MXN funding source
  - `480020e` 2026-12-09 tremendous: read the real webhook payload shape (payload.meta, resource, uuid)
  - `27eafb6` 2026-12-09 tremendous: build log and architecture - real sandbox run, real payload shape
  - `e2ba71d` 2026-12-09 tremendous: build on main without the rewards branch
  - `f04cafb` 2026-12-09 tremendous: architecture, MIGRATION.md and build-log index - on main, not stacked

## Verification
On `main` (2026-12-09, after the rebuild): `pnpm lint`, `pnpm test` (db 2, redis 38, core 425, api 313) and `pnpm build` pass; the Tremendous core and route tests also pass on a fresh empty database.

**Real sandbox run (2026-12-09)**, local API on port 4010, ngrok, a scratch database `laneta_tremendous`, Tremendous's testflight sandbox (funding source in USD, balance 100,000; campaign with MXN products), an admin through Clerk's dev instance:
- `GET /tremendous/balance`: 100,000 USD, as Tremendous reports.
- `approve-claim` (100, 300 and 1,000 MXN): orders created, `approved` straight away (no approval step on this account), the external id matches ours; Tremendous converted 100 MXN to 5.05 USD. The USD balance made the first version's MXN-only check refuse the order: fixed earlier today (check skipped when the currency differs).
- Real signed webhooks: `ORDERS.CREATED` (+1 s) and `REWARDS.DELIVERY.SUCCEEDED` (+15 s) were accepted (signature checked), stored, and the delivery fulfilled the station and sent the "reward delivered" email through Resend (logged as delivered to `delivered@resend.dev`).
- Duplicate event, a late `ORDERS.CANCELED` on a delivered order, an unknown order: 200 and nothing changed or sent; wrong secret 401; non-JSON 400; replay of a stored event changes nothing.
- Missed webhook (webhook deleted): the order stayed `approved`; `resync` made it `delivered`, the station `fulfilled`, sent one email; a second resync changed and sent nothing.
- `mark-delivered` (reason required) closed an order by hand: delivered, who and why recorded, station fulfilled, no email. `reject` refused an approved or delivered order and a fulfilled station, and on a claim with no order freed the station with the reason. `approve-send` refused an order with no approval step. Notes, order read, stuck-orders, webhook-events (with the failed filter) and replay worked.

Not exercised live: approve-send and reject of a pending approval (this sandbox account has no approval step), the sweep function (no order was old enough; it uses the same `syncOrderStatus` that resync proved), 403 for a non-admin and the rate limit (covered by the route tests), and a failed delivery.

## Open issues & follow-ups
- When #32 and this branch are both on `main`: use rewards' `Tx` and `formatClaim` instead of the local copies.
- The admin app finds claims to approve through `GET /api/admin/rewards/claims`, which is in #32: payouts work end to end once both are merged.
- The player socket events (`rewards:claim_fulfilled`, `rewards:claim_rejected`, `rewards:claim_failed`).
- The audit log rows for the 7 admin actions: `admin` #68 wires `tremendousAdminAudit.write` after this branch merges.
- Debit and refund of points on claim and reject: waiting for the user.
- Still untested live: approve-send and reject of a *pending approval*, and a failed delivery, which need a Tremendous account with an approval step or a failing recipient.
