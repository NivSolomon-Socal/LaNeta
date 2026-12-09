# Tremendous core: client, order service and webhook handling in `@laneta/core/tremendous`

| | |
|---|---|
| **Status** | 🔵 branch only |
| **Branch** | `tremendous-core` |
| **PR** | none: stacked on #32, no PR until it merges |
| **Dates** | started 2026-12-09 |
| **Last updated** | 2026-12-09 |
| **Last logged commit** | `bcdf186` tremendous-core: MIGRATION.md - Tremendous core on the branch |
| **Tests** | db 2, redis 38, core 523, api 296 (2026-12-09) |
| **Depends on** | rewards-points-core (`UserStation`, `claimStation`), db-changes (`TremendousOrder`, `TremendousWebhookEvent`), users (soft delete) |
| **Stacked on** | `rewards-points-core` (#32) |

## Why
When a player claims a reward station, an admin approves it and a gift card is paid out through Tremendous. In laneta-server this is `services/tremendous/*` (about 1,100 lines), and it had gaps: a missed webhook recovered by the sync job left the station unfulfilled and sent no email; late webhook events could move an order backwards; a dead order blocked a new claim; the webhook route answered 200 before storing the event. This step ports the logic to `@laneta/core/tremendous` with those fixed. The webhook and admin routes (`tremendous-webhook-admin`) and the stuck-order cron (`tremendous-stuck-orders`) build on it.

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
4. All of it is covered by unit tests with Tremendous mocked and the real test database.

## Non-goals
- Routes, signature check in a route, the admin socket event, the "reward delivered" email: `tremendous-webhook-admin`.
- The 30-minute stuck-order sweep: `tremendous-stuck-orders` (needs `apps/worker`, PR #34).
- Debiting points on a claim or refunding on reject: waiting for the user.

## Anti-goals
- An order must never be paid twice for one claim (external id persisted before the call; one order per station; tested with parallel calls).
- A final order status (`delivered`, `canceled`, `order_failed`) must never change (`canTransition`, tested).
- No Tremendous response body or API key in logs.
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
- `getBalance` (60 s cache), `ensureSufficientBalance` (amount + 5%; 402; balance currency must be MXN; skipped when the lookup fails or the currency is unknown), `findStuckOrders`, `decorateOrder`, `getOrderForClaim`, `updateAdminNotes`.

### Webhooks (`webhook.ts`)
- `verifyWebhookSignature(rawBody, header)`: `sha256=` + HMAC-SHA256, constant-time compare; 500 when no secret is configured.
- `handleWebhookEvent(payload)`: finds the order by Tremendous order id, reward id or external id (and fills in the real id over a `pending:` one), maps the event, applies it. Unknown orders and untracked events change nothing.
- `recordAndProcessWebhook`: stores the event first (a storage error is thrown, so the route can answer 500 and Tremendous retries), then processes it. A processed event id is a `duplicate`; one stored but not finished is processed again when retried.
- `replayWebhookEvent(id)`: 404 unknown, 500 when it fails again; an event that already took effect changes nothing.

### Deliberate changes from laneta-server
| # | Before | Now |
|---|---|---|
| 1 | Sync only wrote the status | Sync, webhook, manual close share `applyOrderStatus` (fulfils the station) |
| 2 | Any event applied last | Allowed moves only; final states stay |
| 3 | Order and station written separately | One transaction |
| 4 | Cancel left the order attached; a failed order left the station claimed forever | Cancel and `order_failed` free the station; a failed delivery can be rejected |
| 5 | Balance call inside the order transaction (up to about 47 s) | Before the lock |
| 6 | Balance currency assumed USD | Must be MXN; unknown skips the check |
| 7 | Manual close allowed `creating` and `pending_approval` | Only `approved`, `delivery_failed`, `flagged` |
| 8 | Reject flipped any station to available (even fulfilled) | Only `claimed` |
| 9 | Replay re-sent emails and sockets | `changed` is false when nothing moved |
| 10 | Webhook route answered 200 before storing | Event stored first, error thrown; retried events finish processing |
| 11 | Amount: any positive number | Whole pesos from 1 to the maximum, points rounded up |
| 12 | axios, logged response bodies | `fetch`, status and message only |
| 13 | A webhook before the real id was saved found nothing | Matched by external id |

## Ops, in order
1. Nothing to run in this branch: no migration, no route, no cron.
2. Before the routes and the cron go live: set `TREMENDOUS_API_KEY`, `_FUNDING_SOURCE_ID`, `_CAMPAIGN_ID`, `_WEBHOOK_SECRET`, `_BASE_URL` (production), `TREMENDOUS_ENABLED=true`.

## Calls made by Claude
- 1 point = 1 MXN, rounded up to a whole peso (the user agreed on 2026-12-09).
- A failed-delivery order can be rejected (it was a dead end before) (2026-12-09).
- Core returns results and doesn't send sockets or email: the routes do, using `changed` and `claim` (2026-12-09).
- `fetch` instead of axios, to add no dependency (2026-12-09).
- The retry delays stay 0.5 s and 1 s as in laneta-server (2026-12-09).

## Changelog
### 2026-12-09: first version
- **Why:** the Tremendous payout logic is the next piece of rewards; the user asked for it and approved the plan, the fixes to every bug found, and keeping the old points logic. **Asked by:** the user.
- **Changed:** new `@laneta/core/tremendous` subpath (config, client, mappers, status, orders, webhook).
- **Commits:**
  - `8d1af52` tremendous-core: @laneta/core/tremendous - client, order service, webhook handling
  - `fe1290d` tremendous-core: architecture - @laneta/core/tremendous
  - `bcdf186` tremendous-core: MIGRATION.md - Tremendous core on the branch
- **Files:** `packages/core/src/tremendous/*` (new), `packages/core/package.json` (export `./tremendous`), `docs/architecture/current-architecture.md` (core row, env vars, diagram), `MIGRATION.md` (Tremendous webhook, admin rewards and scheduler rows).
- **Tests:** core 398 → 523 (125 new in `src/tremendous`: mappers 30, client 15, orders 53, webhook 27); api 296 unchanged.
- **Checked:** `pnpm lint` and `pnpm test` in every workspace, green (2026-12-09).

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/tremendous/config.ts` | Env settings and the enabled switch |
| `packages/core/src/tremendous/client.ts` | fetch client with retries |
| `packages/core/src/tremendous/mappers.ts` | Event and payload to status, display fields, stale check, allowed moves |
| `packages/core/src/tremendous/status.ts` | `applyOrderStatus` |
| `packages/core/src/tremendous/orders.ts` | Order service, balance, stuck orders |
| `packages/core/src/tremendous/webhook.ts` | Signature, event handling, record and replay |
| `packages/core/src/tremendous/*.test.ts`, `test-utils.ts` | Tests |
- Commits, oldest first:
  - `8d1af52` 2026-12-09 tremendous-core: @laneta/core/tremendous - client, order service, webhook handling
  - `cd1f241` 2026-12-09 tremendous-core: build log - first version
  - `fe1290d` 2026-12-09 tremendous-core: architecture - @laneta/core/tremendous
  - `bcdf186` 2026-12-09 tremendous-core: MIGRATION.md - Tremendous core on the branch

## Verification
`pnpm lint` and `pnpm test` (turbo, all workspaces): db 2, redis 38, core 523, api 296, all passing (2026-12-09). Not run against the real Tremendous sandbox: that needs keys and the routes (`/manual-test` in `tremendous-webhook-admin`).

## Open issues & follow-ups
- Stacked on `rewards-points-core` (#32): no PR until #32 is merged with a **merge commit**, then `main` is merged in.
- Debit and refund of points on claim and reject: waiting for the user.
- Routes, the delivered email and the socket event: `tremendous-webhook-admin`. The stuck-order cron needs `apps/worker` (#34, still open).
