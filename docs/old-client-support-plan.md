# Plan: run the player app against the new server

| | |
|---|---|
| **Goal** | The player app (`apps/client`, from `laneta-client-main`) works against `apps/api` + `apps/worker`: locally first, then on GCP |
| **Based on** | [old-client-compatibility.md](old-client-compatibility.md) |
| **Status** | In progress. Each step is its own branch from `main`, planned and approved on its own, with a PR into `main` |
| **Updated** | 2026-12-15 |

## Steps

| # | Branch | Does | Status |
|---|---|---|---|
| 1 | `client` | `laneta-client-main` as `apps/client`, upgraded to Next 16 / React 19 / Clerk 7; optional `NEXT_PUBLIC_SOCKET_URL`; the worker loads `.env.local`; local full stack with `pnpm dev` | branch, PR next |
| 2 | `rate-limit-gcp` | Real user IP behind Cloudflare + the load balancer; signed-in requests counted per user | todo, from `main` |
| 3 | `client-sports-format` | The client reads the new top-events and event-markets format | after #1 merges |
| 4 | ~~`client-onboarding-phone`~~ | Phone field in onboarding, sends `phoneNumber` and `phoneCountry` | **done on `client`** (user, 2026-12-15: needed to run the app locally) |
| 5 | `click-fallback` | Organic `clickId` for users without one, as a worker job with a Redis dedupe | todo |
| 6 | `db-cutover` | Runbook to move the data from Railway to Cloud SQL and switch the webhooks | todo |
| — | Rewards (#63, #64), analytics (#72) | Already built in open PRs | **on hold** (user, 2026-12-15) |

Order: `client` and `rate-limit-gcp` first; then `client-sports-format`; then `click-fallback` and `db-cutover`. Steps 1–4 and 6 block the switch to GCP.

### 2. `rate-limit-gcp`

- `CLIENT_IP_HEADER` picks the header (default `x-real-ip`; `cf-connecting-ip` on GCP).
- In `apps/api/proxy.ts`: a request with a valid Clerk token is counted per user (`user:<clerkId>`), verified, never just decoded; without one, per IP. Same 100 a minute.
- Hosting doc: the load balancer accepts only Cloudflare's IP ranges (Cloud Armor), or anyone could fake `CF-Connecting-IP`.

### 3. `client-sports-format`

| Route | Client reads now | API returns |
|---|---|---|
| `GET /api/top-events` | `events[]` with `event_id`, `league_name`, `sport_code` ("FOOT"), `odds` | `hotGames[]` / `events[]` with `id`, `league`, `sport` ("football"), `markets[]` |
| `GET /api/sports/event/:id/markets` | `data.Sport.SBClass.SBType.Ev.Mkt` | `data.event.markets[]` |

Change `services/caliente.ts` (`transformHotGameToEvent`, `fetchMarketsForEvent`, `fetchAllMarketsForEvent`), `src/app/event/[eventId]/page.tsx` and `src/app/comment/[id]/page.tsx`. Tests from the real-response fixtures in `@laneta/sports`. No server change.

### 6. `db-cutover`

A runbook in `docs/hosting/cutover.md`:

1. **Freeze** laneta-server (no writes); let its BullMQ queues drain.
2. **Copy** the Railway PostgreSQL into Cloud SQL (`pg_dump` / restore).
3. **Migrate:** `prisma migrate deploy`. The 23 laneta-server migrations are identical in `packages/db`, so only the new ones run.
4. **Redis:** nothing to copy. Check first whether laneta-server keeps anything lasting there (e.g. `services/email/templateOverrides.js`).
5. **Config:** the Required config of the compatibility spec.
6. **Switch** the client's API URL and the Clerk, Resend, Tremendous, Genius and Telegram webhook URLs.
7. **Check:** an existing user signs in without onboarding again, with points and watchlist; a live notification; a webhook from each provider.
8. **Rollback:** keep the Railway services stopped but intact for a set period.

Dry run on `laneta-staging` first.

## Decisions

- Old client upgraded to Next 16 and Clerk 7 in `client`, not later (user, 2026-12-15): the Core 2 SDK can't sign in.
- Sports format and phone number fixed in the client, not by a legacy mode in the API (2026-12-15).
- Rewards and analytics PRs wait (user, 2026-12-15).
- Still open: how long to keep Railway as the rollback (step 6).
