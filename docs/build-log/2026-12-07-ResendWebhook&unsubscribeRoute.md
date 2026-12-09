# Resend webhook: delivery events update EmailLog

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `ResendWebhook&unsubscribeRoute` (was `resend-webhook`; renamed 2026-12-08) |
| **PR** | [#55](https://github.com/NivSolomon-Socal/LaNeta/pull/55) → `main` (was #27, closed by the branch rename; #55 also replaces #54) |
| **Dates** | started 2026-12-07 · merged 2026-12-08 |
| **Last updated** | 2026-12-08 |
| **Last logged commit** | `1c857a0` Merge origin/main into ResendWebhook&unsubscribeRoute (#24 clerk-webhook-order) |
| **Tests** | db 2, redis 38, core 200, api 210 (2026-12-08; with `main` at `9aac99d`, including #24) |
| **Depends on** | db (`EmailLog`, `UserPreferences`, `EmailStatus`) and redis (#8, shared Redis client), on `main`. Independent of `email` (#26): it updates `EmailLog` rows whoever wrote them |

## Why
Step 2 of the email migration (step 1: `email` #26, signup emails; step 3: unsubscribe route). Without the webhook, an `EmailLog` never gets past `sent`: no delivery, bounce, open or click is recorded, and addresses that bounce or complain keep getting email.

## What we verified (2026-12-07)
- The old route (`routes/resendWebhook.js`), read in full: its status codes, error strings and event handling.
- Resend's event payload, from the `resend` 6.42.0 type definitions (`WebhookEventPayload`): `bounce` is `{ type, subType, message }` with `type` `Permanent` / `Transient` / `Undetermined`; `failed` is `{ reason }`; `tags` is a string record; the top-level `created_at` is when the event happened, `data.created_at` when the email was created.
- That means two old bugs: hard-bounce suppression compared `bounce.type` with `"hard"` and never fired; `errorMessage` read `bounce.description` / `error.message`, which don't exist.
- `contact.unsubscribed` was never reached in the old route: contact events have no `email_id`, and that check returned `skipped: 'no email_id'` first.
- `svix` 2.11.2 `Webhook.verify()` returns `undefined` (found when the first route tests failed): the route parses the body itself after the check.

## Goals
1. Same contract as laneta-server: `500 Webhook secret not configured`, `400 Missing svix headers`, `400 Webhook verification failed`, `200 { received: true }` plus `skipped: "no email_id" | "no matching log" | "duplicate"`.
2. Each tracked event updates the matching `EmailLog` as laneta-server did, with its bugs fixed.
3. A repeated, late or out-of-order delivery never moves an `EmailLog` backwards or changes a recorded time.
4. A hard bounce or spam complaint stops all email to that user.
5. A redelivered event (same `svix-id`) is handled once, as in laneta-server, so a repeated complaint or hard bounce can't turn preferences off again after the user turned them back on.

## Non-goals
- Campaign recipient counters and the admin `email:delivered` / `campaign:progress` socket events: with campaigns and `apps/worker`.
- `email.received` (inbound support tickets; `SupportTicket` was removed in `db-changes`) and `contact.unsubscribed` (dead in laneta-server; Resend Audiences aren't used). Decided by the user.

## Anti-goals
- An event that regresses a status (a late `sent` after `delivered`). Tested.
- A database error answered 2xx, so Resend never retries. Tested (500, and the retry succeeds).
- Suppression failing because a user has no preferences row. Tested.
- Redis being down blocking or dropping events. Tested: without a store, or with Redis unreachable, every delivery is handled.
- An event lost because a redelivery was acknowledged while the first attempt was still running and then failed or crashed. Tested: that redelivery answers 409, and a retry after a crashed attempt's claim expires is handled.

## Design
### Route (`apps/api/app/api/webhooks/resend/route.ts`)
Secret check → svix headers check → `Webhook.verify(rawBody)` then `JSON.parse` (any failure: 400) → claim the `svix-id` → `applyResendEmailEvent` → 200. An unexpected error answers `500 Webhook handling failed` (laneta-server answered 400 for everything). Error bodies are `{ success: false, error }` like the other routes (was `{ error }`; Resend reads only the status).

### Dedup (`apps/api/lib/webhook-dedup.ts`)
Ported from laneta-server. `claimWebhookDelivery(svixId)`, after the signature check so unsigned requests can't claim ids:
- `SET webhook:svix:<id> processing NX EX 300`. If the id is taken, its value decides:
  - `done` (or laneta-server's `1`): handled in the last 24h → `200 { received: true, skipped: "duplicate" }`.
  - `processing`: an earlier attempt is still running, or crashed → `409 Delivery already being handled`, so Resend retries later. laneta-server answered 200 here, which loses the event if that attempt then fails or never finishes. A crashed attempt's claim expires after 5 min, and the next retry (Resend retries for hours) is handled.
- Handled (including `skipped` outcomes): the key is set to `done` for 24h.
- Answering 500: the key is deleted so Resend's retry is handled.
- Fails open: `REDIS_URL` unset, Redis down or a command error (the shared client gives up after 1s) → the delivery is handled; extend/release errors are logged, never thrown. Every write stays safe to repeat, so this only costs repeated work.
- `DedupStore` interface with `RedisDedupStore` and `MemoryDedupStore`; `setDedupStore` swaps it in tests, like `setRateLimiter`.

### `@laneta/core/email-events`
- `validation.ts`: zod (loose) schema of the fields read; a payload that doesn't match is skipped as "no email_id".
- `service.ts` `applyResendEmailEvent(payload)` → `applied { emailLogId, changed, suppressedUserId }` / `skipped { reason }` / `ignored { type }`:
  1. No `email_id` → skipped. Untracked type (`delivery_delayed`, `received`, `scheduled`, `suppressed`, …) → ignored.
  2. `EmailLog` by `resendMessageId`, else by the `email_log_id` tag, storing the Resend id only if none was stored. None → skipped.
  3. Status, only forward: queued < sent < delivered < bounced = failed < complained (`updateMany` with `status in [lower ranks]`). `bounced` stores `"<type>: <message>"` or `Bounced`, `failed` stores `failed.reason` or `Delivery failed`, `complained` stores `Spam complaint`.
  4. `deliveredAt` / `openedAt` / `clickedAt`: set once (first time, decided by the user), from the event's `created_at` (processing time if missing).
  5. Hard bounce (`Permanent`; `hard` also accepted) or complaint: `alerts`, `sportsAlerts`, `oddsAlerts`, `weeklyDigest`, `promotions` all off (decided by the user; was `alerts` only).

### Config
`RESEND_WEBHOOK_SECRET` (required; missing → 500). `svix` 2.11.2 moved from api devDependencies to dependencies.

## Ops, in order
1. Resend dashboard → Webhooks: add `https://<api>/api/webhooks/resend` with the 7 `email.*` events; copy its signing secret.
2. Set `RESEND_WEBHOOK_SECRET` on the `api` Railway service.
3. While laneta-server still sends email, its own webhook endpoint stays; each server updates only `EmailLog` rows it can find, so both can run.

## Calls made by Claude
- Event time from the top-level `created_at`, not processing time (2026-12-07; in the approved plan).
- `bounced` and `failed` have the same rank, so neither overwrites the other (2026-12-07).
- `deliveredAt` is recorded even when a later status (complained) arrived first (2026-12-07).
- The tag fallback only fills an empty `resendMessageId` (laneta-server overwrote it) (2026-12-07).
- A signed body that isn't JSON answers 400 like a bad signature, as laneta-server's catch-all did (2026-12-07).
- `@laneta/core/email-events` is its own subpath, so this PR doesn't depend on `email` (#26) (2026-12-07; in the approved plan).
- Dedup lives in `apps/api/lib` (next to the rate limiter), not in `@laneta/redis` or core: it is HTTP-delivery logic (2026-12-08; approved with the plan).
- Same key format as laneta-server (`webhook:svix:<id>`) and the same TTLs (2026-12-08; approved).
- 409 (not 200) for a delivery still being handled; any value other than `processing` counts as handled (2026-12-08; approved after the pre-review check).

## Changelog

### 2026-12-08: merged in #55
- **Why:** PR [#55](https://github.com/NivSolomon-Socal/LaNeta/pull/55) was merged into `main` (merge commit `f739990`, 2026-12-08 12:50 UTC); this entry was added by `/build-log sync` on 2026-12-08, since the post-merge update was skipped. **Asked by:** the user.
- **Changed:** status → ✅ merged.
- **Checked:** `/verify` on `main` at `ddd457f` (2026-12-08): lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

### 2026-12-08: `main` merged in (#24 clerk-webhook-order)
- **Why:** #24 merged into `main` and #55 had conflicts. **Asked by:** the user ("fix conflicts on #55").
- **Changed:** no behaviour change in this step. Conflicts only in docs, both sides kept: the build-log index (main's Clerk webhook order row plus this branch's Resend webhook and Unsubscribe rows, renumbered 19–24) and the architecture doc (the unsubscribe and Resend webhook routes, plus main's updated Clerk webhook row; #24, #26 and this PR dropped from In flight; base `9aac99d`). `MIGRATION.md` merged without conflicts. No code file changed on both sides.
- **Commits:** `1c857a0` Merge origin/main into ResendWebhook&unsubscribeRoute (#24 clerk-webhook-order)
- **Checked:** `pnpm turbo run lint test --force`: 9/9 tasks, db 2 / redis 38 / core 200 / api 210.

### 2026-12-08: checked live against Resend
- **Why:** check sending and the webhook against the real Resend, not only signed test requests. **Asked by:** the user.
- **Changed:** nothing in the code.
- **Checked:** the PR branch's api in dev on port 4000, exposed by ngrok, with `laneta_dev` and local Redis. The Resend account has no verified domain, so the sender was the sandbox `onboarding@resend.dev`, sending to Resend's test inboxes. Three signed Clerk `user.created` events (200 each) created users with `delivered+…`, `bounced+…` and `complained+…@resend.dev`. Each got a real welcome email, and Resend's webhooks, through ngrok, gave:
  - delivered: `EmailLog` `delivered`, `deliveredAt` within a second of `sentAt`; preferences unchanged.
  - bounced: `bounced`, with Resend's `Permanent: …hard bounce…` message; all five preferences off (the hard-bounce fix, on the real payload).
  - complained: `delivered`, then `complained` (`Spam complaint`); all five preferences off.
  - Redis: every Resend delivery left one `webhook:svix:<id>` key marked `done`.
  - Unsubscribe: the welcome email fetched from Resend has one link, `https://laneta.ai/unsubscribe?uid=…&token=…`. Its `uid` and `token` posted to `/api/unsubscribe` through ngrok → 200, preferences `f|f|t|f|f`. The same token with one character changed → 403.
  - Not covered: opens and clicks (test inboxes don't make them), the team notification (`ADMIN_NOTIFY_EMAILS` unset), the real sender `lanetamailer.com` (not verified in this Resend account). The test users were deleted afterwards.

### 2026-12-08: `oddsAlerts` decision recorded
- **Why:** the user decided unsubscribe keeps `oddsAlerts` on, as in laneta-server. **Asked by:** the user.
- **Changed:** docs only (`MIGRATION.md`, the unsubscribe step's build log, PR #55's description); see [2026-12-08-unsubscribeRoute.md](2026-12-08-unsubscribeRoute.md).
- **Commits:** `e756a3d` ResendWebhook&unsubscribeRoute: MIGRATION.md - oddsAlerts stays on (decided)

### 2026-12-08: unsubscribe route merged in; branch renamed; PR #55
- **Why:** steps 2 and 3 of the email feature ship as one PR. **Asked by:** the user ("merge 2 branches into 1, both taking care of the same email feature").
- **Changed:** `unsubscribeRoute` (step 3, PR #54) merged into this branch: `POST /api/unsubscribe` and `unsubscribeUser` in `@laneta/core/email`. Its design lives in [2026-12-08-unsubscribeRoute.md](2026-12-08-unsubscribeRoute.md). No change to the webhook. Conflicts only in docs, both sides kept: the architecture doc (both routes, both core modules, gaps) and the build-log index. #54 closed and `unsubscribeRoute` deleted. The branch was renamed on GitHub from `resend-webhook` to `ResendWebhook&unsubscribeRoute`; GitHub closed #27 because its head branch was renamed (a PR's head can't change), so the work continues in #55.
- **Commits:** `c649b98` Merge unsubscribeRoute into resend-webhook: email steps 2 and 3 in one branch
  `d9bc968` ResendWebhook&unsubscribeRoute: architecture and MIGRATION.md - branch renamed, PR #55
- **Tests:** core 190 → 200, api 166 → 178 (the unsubscribe tests).
- **Checked:** `pnpm turbo run lint test --force`: 9/9 tasks, 418 tests. Live, both routes on one server (`laneta_test`, real Svix signatures and HMAC links): `email.delivered` `sent` → `delivered`; unsubscribe → preferences `f|f|t|f|f`; `email.complained` → `f|f|f|f|f` and `complained`; unsubscribe again 200; bad signature 400.

### 2026-12-08: `main` merged in (#26 email, #53 workflow)
- **Why:** #26 (signup emails) and #53 (stacked-branch rule) merged into `main`; #27 conflicted with it. **Asked by:** the user ("pull the last version of main and fix conflicts").
- **Changed:** no behaviour change in this step. Conflicts, all "both added", resolved by keeping both: `packages/core/package.json` (`./email` and `./email-events` exports), `apps/api/.env.example` (email vars, then `RESEND_WEBHOOK_SECRET`), `MIGRATION.md` (this branch's Resend row, now listing the dedup; `main`'s QStash row), `docs/build-log/README.md` (Email 20, Resend webhook 21, Workflow 22), `docs/architecture/current-architecture.md` (both packages, both webhooks, Resend as sending + delivery events, all env vars, QStash not used).
- **Commits:** `8413b35` Merge origin/main into resend-webhook
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 190, api 166: #26's and #27's suites together), `pnpm build` ✅.

### 2026-12-08: 409 for a delivery still being handled
- **Why:** the pre-review check of #27 (asked by the user) found that the dedup answered 200 "duplicate" to a redelivery while the first attempt was still running. If that attempt then failed (500) or the process crashed, Resend had already stopped retrying and the event was lost, e.g. a complaint, so the user kept getting email. Same flaw as laneta-server. **Asked by:** the user ("make the explained fix on resend-webhook").
- **Changed:** the key holds `processing` while claimed and `done` once handled; `done` → 200 duplicate, `processing` → 409 so Resend retries; a key from laneta-server (`1`) counts as handled.
- **Commits:** `99d462a` resend-webhook: retry-later (409) for a delivery still being handled
  `9117723` resend-webhook: architecture - 409 for a delivery still being handled
- **Files:** `apps/api/lib/webhook-dedup.ts` + test, `apps/api/app/api/webhooks/resend/route.ts` + test, `docs/architecture/current-architecture.md`.
- **Tests:** api 156 → 159: dedup stores report `processing` then `done` (real Redis and memory), a laneta-server key counts as handled; route: a repeat while in progress answers 409 and writes nothing, a crashed attempt's retry is handled once its claim expires.
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 143, api 159), `pnpm build` ✅. Live on the production build with real Redis: `processing` → 409, `done` → 200 duplicate, free → handled and the key set to `done` with a 24h TTL.

### 2026-12-08: pre-review check
- **Why:** check and test #27 before code review. **Asked by:** the user.
- **Checked:** PR checks clean (up to date with `main`, only this branch's commits, no migrations, no leftovers or secrets, lockfile matches). Live on the production build with the test DB and Redis: signed `delivered` / `opened` / `complained` → 200 with the `EmailLog` and preferences updated; same `svix-id` → `skipped: "duplicate"`; wrong secret or missing headers → 400; 150 webhook calls from one IP all 200 with no rate-limit headers, while `/api/user/me` from one IP hit 429 after 100. Found the in-progress duplicate issue fixed above.

### 2026-12-08: dedup deliveries by svix-id in Redis
- **Why:** a review of the branch's rate limits and retries (asked by the user) found the Redis dedup was waiting on #8, which is now merged. Without it, a redelivered complaint or hard bounce turned preferences off again after the user re-enabled them. **Asked by:** the user ("check if the branch implements correct rate-limits & retries", then approved the fix).
- **Changed:** the route claims each `svix-id` in Redis as laneta-server did; duplicates answer `skipped: "duplicate"`. The rest of the review found nothing to change: webhooks stay exempt from the general rate limit (as in laneta-server; bursts from Resend), the signature is checked before any DB work, 500 on unexpected errors makes Resend retry, and writes are safe to repeat.
- **Commits:** `aba825f` resend-webhook: dedup deliveries by svix-id in Redis
  `954febc` resend-webhook: architecture - svix-id dedup in Redis
- **Files:** `apps/api/lib/webhook-dedup.ts` + test (new), `apps/api/app/api/webhooks/resend/route.ts` + test, `docs/architecture/current-architecture.md`.
- **Tests:** api +11: 6 in `lib/webhook-dedup.test.ts` (real Redis DB 15: claim TTL, duplicate, 24h after handled, release on failure; Redis down; no store; extend/release errors; memory TTL) and 5 route tests (repeated complaint skipped and preferences kept, skipped delivery remembered, 500 releases the id and the retry is handled, a bad signature claims nothing, no store handles everything).
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 143, api 156), `pnpm build` ✅.

### 2026-12-07: `main` merged in
- **Why:** keep the branch on the latest `main` (Redis #8 merged).
- **Commits:** `bb98b88` Merge origin/main into resend-webhook

### 2026-12-07: PR #27 opened
- **Why:** step verified and the dependency check passed. **Asked by:** the user.
- **Changed:** status 🔵 branch only → 🟡 PR open (#27 → `main`); `MIGRATION.md` row `branch` → `pr`.
- **Commits:** `89fa948` resend-webhook: MIGRATION.md - PR #27 open

### 2026-12-07: Resend webhook ported
- **Why:** step 2 of moving email from laneta-server. **Asked by:** the user ("start step 2", plan approved with the recommended answers).
- **Changed:** no `/api/webhooks/resend` → the route above; hard-bounce suppression now works; first open/click kept; unexpected errors 500.
- **Commits:** `d920894` resend-webhook: POST /api/webhooks/resend updates EmailLog from Resend events
  `324baf5` resend-webhook: architecture - /api/webhooks/resend and @laneta/core/email-events
  `a0ef2d6` resend-webhook: MIGRATION.md - Resend webhook on branch
- **Files:** `packages/core/src/email-events/*` (new), `packages/core/package.json` (`./email-events`), `apps/api/app/api/webhooks/resend/route.ts` + test (new), `apps/api/package.json` (`svix` to dependencies), `apps/api/.env.example`, `docs/architecture/current-architecture.md`, `MIGRATION.md`.
- **Tests:** core 122 → 143 (21 in `email-events/service.test.ts`), api 84 → 96 (12 in `webhooks/resend/route.test.ts`).
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, core 143, api 96), `pnpm build` ✅.

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/email-events/validation.ts` | zod schema of the Resend event fields read |
| `packages/core/src/email-events/service.ts` | `applyResendEmailEvent` |
| `apps/api/app/api/webhooks/resend/route.ts` | Svix check, parse, dedup, status codes |
| `apps/api/lib/webhook-dedup.ts` | `claimWebhookDelivery`, Redis and memory stores |
- Commits (oldest first):
  - `d920894` 2026-12-07 resend-webhook: POST /api/webhooks/resend updates EmailLog from Resend events
  - `324baf5` 2026-12-07 resend-webhook: architecture - /api/webhooks/resend and @laneta/core/email-events
  - `a0ef2d6` 2026-12-07 resend-webhook: MIGRATION.md - Resend webhook on branch
  - `89fa948` 2026-12-07 resend-webhook: MIGRATION.md - PR #27 open
  - `bb98b88` 2026-12-07 Merge origin/main into resend-webhook
  - `aba825f` 2026-12-08 resend-webhook: dedup deliveries by svix-id in Redis
  - `954febc` 2026-12-08 resend-webhook: architecture - svix-id dedup in Redis
  - `88922f6` 2026-12-08 resend-webhook: build log - svix-id dedup in Redis
  - `99d462a` 2026-12-08 resend-webhook: retry-later (409) for a delivery still being handled
  - `9117723` 2026-12-08 resend-webhook: architecture - 409 for a delivery still being handled
  - `1783c84` 2026-12-08 resend-webhook: build log - 409 for a delivery still being handled
  - `8413b35` 2026-12-08 Merge origin/main into resend-webhook
  - `c649b98` 2026-12-08 Merge unsubscribeRoute into resend-webhook (merge; brings `7778cd1`, `3e5cdb7`, `469fb12`, `1153807`, `10e30e3`, `ded9238`)
  - `d9bc968` 2026-12-08 ResendWebhook&unsubscribeRoute: architecture and MIGRATION.md - branch renamed, PR #55
  - `438d3bc` 2026-12-08 ResendWebhook&unsubscribeRoute: build log - unsubscribe route merged in, branch renamed, PR #55
  - `e756a3d` 2026-12-08 ResendWebhook&unsubscribeRoute: MIGRATION.md - oddsAlerts stays on (decided)
  - `2a22daf` 2026-12-08 ResendWebhook&unsubscribeRoute: build log - checked live against Resend
  - `1c857a0` 2026-12-08 Merge origin/main into ResendWebhook&unsubscribeRoute (merge; #24 clerk-webhook-order)

## Verification
- 2026-12-08 (`main` with #24 merged in): 9/9 lint + test tasks, db 2 / redis 38 / core 200 / api 210.
- 2026-12-08 (unsubscribe route merged in): 9/9 lint + test tasks, db 2 / redis 38 / core 200 / api 178; live run of both routes as in the Changelog.
- 2026-12-08 (409 fix): `pnpm lint` ✅, `pnpm test` ✅ db 2 / redis 38 / core 143 / api 159, `pnpm build` ✅; live check with real Redis as in the Changelog.
- 2026-12-08: install ✅, `prisma generate` ✅, `pnpm lint` ✅, `pnpm test` ✅ db 2 / redis 38 / core 143 / api 156, `pnpm build` ✅. Dedup tested against a real local Redis (DB 15) and an unreachable one.
- 2026-12-07: install (frozen lockfile) ✅, `prisma generate` ✅, `pnpm lint` ✅, `pnpm test` ✅ db 2 / core 143 / api 96, `pnpm build` ✅ (`ƒ /api/webhooks/resend`).
- Core (real test DB): each event type; late `sent` and `delivered`, bounced vs failed, repeated open/click/delivered; missing `created_at`; tag fallback with and without a stored id; no matching log; no `email_id` / malformed; ignored types write nothing; Permanent vs Transient bounce; complaint; missing preferences row.
- API (real Svix signatures): missing secret 500, missing headers 400, wrong secret 400 with nothing changed, tampered body 400, signed non-JSON 400; delivered 200; hard bounce suppression; repeated delivery; skipped shapes; ignored types; DB error 500 then a successful retry.
- 2026-12-08, live against Resend (sandbox sender, Resend's test inboxes, through ngrok): delivered, hard bounce and complaint update `EmailLog` and preferences as designed; unsubscribe from the real email's link works. Opens, clicks, the team notification and the `lanetamailer.com` sender are not covered yet.

## Open issues & follow-ups
- Before deploy: verify `lanetamailer.com` in the production Resend account, and check opens and clicks with a real inbox.
- The Clerk webhook (also Svix) could use the same `claimWebhookDelivery`; its handlers are already safe to repeat, so it isn't needed now.
