# Resend webhook: delivery events update EmailLog

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `resend-webhook` |
| **PR** | [#27](https://github.com/NivSolomon-Socal/LaNeta/pull/27) → `main` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `89fa948` resend-webhook: MIGRATION.md - PR #27 open |
| **Tests** | db 2, core 143, api 96 (2026-12-07) |
| **Depends on** | db (`EmailLog`, `UserPreferences`, `EmailStatus`), on `main`. Independent of `email` (#26): it updates `EmailLog` rows whoever wrote them |

## Why
Step 2 of the email migration (step 1: `email` #26, signup emails; step 3: unsubscribe route). Without the webhook, an `EmailLog` never gets past `sent`: no delivery, bounce, open or click is recorded, and addresses that bounce or complain keep getting email.

## What we verified (2026-12-07)
- The old route (`routes/resendWebhook.js`), read in full: its status codes, error strings and event handling.
- Resend's event payload, from the `resend` 6.42.0 type definitions (`WebhookEventPayload`): `bounce` is `{ type, subType, message }` with `type` `Permanent` / `Transient` / `Undetermined`; `failed` is `{ reason }`; `tags` is a string record; the top-level `created_at` is when the event happened, `data.created_at` when the email was created.
- That means two old bugs: hard-bounce suppression compared `bounce.type` with `"hard"` and never fired; `errorMessage` read `bounce.description` / `error.message`, which don't exist.
- `contact.unsubscribed` was never reached in the old route: contact events have no `email_id`, and that check returned `skipped: 'no email_id'` first.
- `svix` 2.11.2 `Webhook.verify()` returns `undefined` (found when the first route tests failed): the route parses the body itself after the check.

## Goals
1. Same contract as laneta-server: `500 Webhook secret not configured`, `400 Missing svix headers`, `400 Webhook verification failed`, `200 { received: true }` plus `skipped: "no email_id" | "no matching log"`.
2. Each tracked event updates the matching `EmailLog` as laneta-server did, with its bugs fixed.
3. A repeated, late or out-of-order delivery never moves an `EmailLog` backwards or changes a recorded time.
4. A hard bounce or spam complaint stops all email to that user.

## Non-goals
- Redis dedup by `svix-id`: comes with Redis (#8). Until then idempotent writes make duplicates harmless.
- Campaign recipient counters and the admin `email:delivered` / `campaign:progress` socket events: with campaigns and `apps/worker`.
- `email.received` (inbound support tickets; `SupportTicket` was removed in `db-changes`) and `contact.unsubscribed` (dead in laneta-server; Resend Audiences aren't used). Decided by the user.

## Anti-goals
- An event that regresses a status (a late `sent` after `delivered`). Tested.
- A database error answered 2xx, so Resend never retries. Tested (500, and the retry succeeds).
- Suppression failing because a user has no preferences row. Tested.

## Design
### Route (`apps/api/app/api/webhooks/resend/route.ts`)
Secret check → svix headers check → `Webhook.verify(rawBody)` then `JSON.parse` (any failure: 400) → `applyResendEmailEvent` → 200. An unexpected error answers `500 Webhook handling failed` (laneta-server answered 400 for everything). Error bodies are `{ success: false, error }` like the other routes (was `{ error }`; Resend reads only the status).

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

## Changelog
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
| `apps/api/app/api/webhooks/resend/route.ts` | Svix check, parse, status codes |
- Commits (oldest first):
  - `d920894` 2026-12-07 resend-webhook: POST /api/webhooks/resend updates EmailLog from Resend events
  - `324baf5` 2026-12-07 resend-webhook: architecture - /api/webhooks/resend and @laneta/core/email-events
  - `a0ef2d6` 2026-12-07 resend-webhook: MIGRATION.md - Resend webhook on branch
  - `89fa948` 2026-12-07 resend-webhook: MIGRATION.md - PR #27 open

## Verification
- 2026-12-07: install (frozen lockfile) ✅, `prisma generate` ✅, `pnpm lint` ✅, `pnpm test` ✅ db 2 / core 143 / api 96, `pnpm build` ✅ (`ƒ /api/webhooks/resend`).
- Core (real test DB): each event type; late `sent` and `delivered`, bounced vs failed, repeated open/click/delivered; missing `created_at`; tag fallback with and without a stored id; no matching log; no `email_id` / malformed; ignored types write nothing; Permanent vs Transient bounce; complaint; missing preferences row.
- API (real Svix signatures): missing secret 500, missing headers 400, wrong secret 400 with nothing changed, tampered body 400, signed non-JSON 400; delivered 200; hard bounce suppression; repeated delivery; skipped shapes; ignored types; DB error 500 then a successful retry.
- Not checked live yet against Resend.

## Open issues & follow-ups
- Redis dedup by `svix-id` once #8 is on `main`.
- Merging with #26: `packages/core/package.json` `exports` and `docs/architecture/current-architecture.md` both change; keep both sides.
