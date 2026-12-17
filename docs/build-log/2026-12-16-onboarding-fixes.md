# Onboarding fixes: required fields enforced in the client and the API, steps in the URL

| | |
|---|---|
| **Status** | 🟡 PR open (into `client`) |
| **Branch** | `onboarding-fixes` |
| **PR** | [#76](https://github.com/NivSolomon-Socal/LaNeta/pull/76) → `client` |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `b5ed334` onboarding-fixes: architecture - per-player rate limit through the client, /me retries, public pages |
| **Tests** | api 531, core 712 (5 skipped), client 84, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-17) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

The phone number became required in onboarding, but the column is new: all 263 production users have none, and all of them have `onboardingCompleted = true` (read-only check of the Railway database, 2026-12-16). The client redirected only on `onboardingCompleted`, so they would never be asked for it. A local test user with no phone number (`onboardingCompleted = true`) landed on the dashboard with no prompt.

The plan is in `docs/onboarding-required-fields-plan.md`.

## What we verified (2026-12-16)

- `GET /api/user/me` fills unanswered preferences with defaults, so the client can't tell "never answered" from "answered 100". The server has to say what's missing.
- `POST /api/user/onboarding` refuses onboarded users (400 "Onboarding already completed"). `PATCH /api/user/me` already accepts every onboarding field and creates a missing preferences row.
- New users get a preferences row (with defaults) at signup, so "no preferences row" means "missing" only after onboarding.
- Ways around onboarding found in the code:
  - the client guard rendered the page when `/me` failed (`user` null)
  - pages rendered before Clerk loaded
  - no API route checked onboarding (laneta-server didn't either)
- The client's `/api/*` pass-through routes keep the API's status and body.

## Goals

1. A signed-in player missing any required field (`time`, `phone`, `alerts`) can't use player features, in the client or through the API.
2. Exactly one field missing → that step only, then back to the page they were opening.
3. Two or more missing → the full flow from the start, prefilled with earlier answers.
4. Every onboarding step has its own URL; Back and reload keep the step.

## Non-goals

- Phone verification by SMS; the number stays unverified and not unique.
- Socket.io connections (receive-only) and the Telegram bot.
- Changing `onboardingCompleted` for existing users.

## Anti-goals

- An onboarded user's earlier answers must never be overwritten by defaults.
- Admin routes must never require a player's onboarding.
- `next` must never send the user to another site.

## Design

### Data and `/me` (`@laneta/core/users`)

`missingOnboardingFields(user)` returns the missing required steps, in onboarding order:
- **Onboarding not completed:** `["time", "phone", "alerts"]`.
- **Completed:** `phone` when `phoneNumber` is empty, and `time` + `alerts` when there is no `UserPreferences` row.

`GET /api/user/me` returns it as `missingFields`. No schema change.

### API (`apps/api/lib/auth.ts`)

`withAuth` checks every signed-in user with a row. Missing fields → **403** `{ success: false, error: "Onboarding incomplete", missingFields }`, after the ban check.

Not checked:
- routes with `allowIncomplete: true`: `GET`/`PATCH /api/user/me`, `POST /api/user/onboarding`, `PATCH /api/user/tracking`
- `withRole` (admin routes)
- internal API key requests
- `pending` users (no row yet)

Checked: comments (post, delete, like, report), watchlist, `alerts/toggle`, `subscription`.

### Client

- **Steps** (`src/lib/onboarding.ts`): `/onboarding?step=budget|accounts|time|phone|alerts`. The phone number is its own step, before alerts.
  - `resolveStep` maps an unknown value to the first step, and keeps the user from skipping past an invalid amount or phone number.
  - Next, Back and the step bar `router.push` the URL, keeping `next` and `gtm_signup`. The step bar shows only the current step's name (5 names don't fit the card).
- **Modes** (`onboardingMode`):

  | Mode | Who | Flow | Saved with |
  |---|---|---|---|
  | `new` | not onboarded | full flow | `POST /api/user/onboarding` |
  | `full` | onboarded, 2+ fields missing | full flow, prefilled (`prefillFromUser`) | `PATCH /api/user/me` |
  | `single` | onboarded, 1 field missing | that step only ("GUARDAR", no progress bar) | `PATCH /api/user/me`, then `next` or `/dashboard` |
  | `done` | nothing missing | "LISTO" screen | — |

- **Redirect** (`onboardingRedirect`, used in `UserContext`):
  - `new` and `full` go to `?step=budget`.
  - `single` goes to `?step=<step>&next=<current url>`. `safeNext` accepts only same-site paths and never `/onboarding` itself.
  - Never redirected: `/sign-in`, `/sign-up`, `/onboarding`, `/privacy-policy`, `/terms-of-use`, `/unsubscribe`.
- **Failing closed** (`UserContext`):
  - A signed-in user on a protected page sees nothing while `/me` first loads or a redirect is due.
  - `/me` is fetched on sign-in and on `refetch()`, not on every navigation; the redirect runs from the loaded user on each page change.
  - Passing failures (429, 5xx, network) are retried 3 times (1/2/4 s, or `Retry-After` up to 10 s, with jitter; `src/lib/user-retry.ts`). A failed refetch keeps a user already loaded.
  - If `/me` still fails, they see "No pudimos cargar tu cuenta / Reintentar" (inline styles: Tailwind doesn't scan `src/contexts`).
  - While signed in, `window.fetch` is wrapped: a 403 "Onboarding incomplete" from any call redirects to the right step.
- **Public pages** (`src/lib/public-routes.ts`, used by Clerk's middleware in `src/proxy.ts`): `/unsubscribe`, `/privacy-policy` and `/terms-of-use` open without signing in, like `/` and sign-in/up.
- **Per-player rate limit:** the client's `/api/*` server routes call the API from the client's server, so the API saw one address for every player. They now send the player's IP (`X-Client-IP`, from `X-Real-IP`) with `CLIENT_PROXY_SECRET` (`X-Client-Proxy-Key`; `src/lib/api-proxy.ts`). The API's `clientIp` uses `X-Client-IP` only with a valid key. A separate secret from `INTERNAL_API_KEY`, which skips the rate limit and passes as internal on `allowApiKey` routes.
- **Fallback:** without `missingFields` (an API not yet deployed), the client assumes all required fields are missing before onboarding, and only `phone` after it.

## Calls made by Claude

- Check on by default in `withAuth`, with an `allowIncomplete` opt-out, instead of an opt-in flag, so a new player route is protected unless it says otherwise (2026-12-16).
- `subscription` and comment delete are blocked for incomplete users too (2026-12-16).
- Pages still render before Clerk loads, so the landing page stays server-rendered. The API's 403 covers that moment, instead of hiding every page until Clerk is ready (2026-12-16).
- `window.fetch` wrapper for the 403, instead of changing every call site (2026-12-16).
- The full-flow `PATCH /me` doesn't send `timeZone` or `coordinates`, so the user's stored time zone is kept (2026-12-16).

## Changelog

### 2026-12-17: one failed `/me` locked players out; one rate limit for all players; unsubscribe behind sign-in
- **Why:** findings on #76. **Asked by:** the user (plan approved, "implement it on onboarding-fixes").
  - The client's server routes call the API from one address, so all players shared the general limit (100 a minute). A 429 or 500 on `/me` replaced every protected page with the retry screen, and `/me` was fetched again on every navigation.
  - Clerk's middleware in the client didn't list `/unsubscribe`, `/privacy-policy` or `/terms-of-use` as public, so the email footer link sent signed-out readers to sign-in.
- **Changed:**
  - API: `clientIp` counts `X-Client-IP` when `X-Client-Proxy-Key` matches `CLIENT_PROXY_SECRET`.
  - Client: all 12 server routes that call the API send `apiProxyHeaders(request)`.
  - `UserContext`: `/me` retries, user kept on a failed refetch, no `/me` per navigation, redirect from the loaded user.
  - Public routes moved to `src/lib/public-routes.ts`, with the three pages added.
  - `CLIENT_PROXY_SECRET` in both `.env.example` files.
- **Commits:**
  - `60a25f4` onboarding-fixes: per-player rate limit, /me retries, public unsubscribe
  - `b5ed334` onboarding-fixes: architecture - per-player rate limit through the client, /me retries, public pages
- **Files:**
  - `apps/api/lib/rate-limit.ts`
  - `apps/client/src/lib/api-proxy.ts` (new)
  - `apps/client/src/lib/user-retry.ts` (new)
  - `apps/client/src/lib/public-routes.ts` (new)
  - `apps/client/src/contexts/UserContext.tsx`
  - `apps/client/src/proxy.ts`
  - `apps/client/src/app/api/**`: 12 routes
- **Tests:**
  - api 526 → 531 (`rate-limit.test.ts`: forwarded IP with a valid, wrong or missing key, unset secret, junk value, separate counts per player)
  - client 66 → 84 (`api-proxy.test.ts`, `user-retry.test.ts`, `public-routes.test.ts`)
- **Checked:**
  - `pnpm lint`, `pnpm test`, `pnpm build`: all pass.
  - Headless Chrome (Playwright, outside the repo) on this branch's API (:4002) and client (:3002), with `CLIENT_PROXY_SECRET` set on both. Signed in as `no-phone+clerk_test@example.com` with a Clerk sign-in token. **17/17 checks passed:**
    - Signed out: `/unsubscribe` stays open and posts (shows the API's answer); `/privacy-policy` and `/terms-of-use` stay open; `/dashboard` still goes to sign-in.
    - `/me` answering 503 twice: retried, and the dashboard loads without the retry screen (3 calls).
    - `/me` answering 429 with `Retry-After: 60`: retry screen after ~1 s; Reintentar recovers.
    - 3 client-side navigations: 0 `/me` requests.
    - Signed in: `/unsubscribe` isn't redirected.
    - Through the client's `/api/user/subscription`, as players with different IPs: player A's 100 requests pass and the 101st gets 429; player B isn't limited.
    - Phone cleared temporarily (restored afterwards): `/dashboard` and `/watchlist` → `/onboarding?step=phone&next=<page>`.
- **Deploy:** set `CLIENT_PROXY_SECRET` to the same value on the API and the client. Until both have it, the API counts as before.

### 2026-12-16: latest `client` merged in
- **Why:** bring the branch up to date with its base, so it has `client`'s nested-button fix (WatchButton beside the selection button instead of inside it: hydration error on the event page) and the Google Translate guard. **Asked by:** the user ("update all of the branches that checked out from client").
- **Changed:** nothing in this branch's own behaviour. The architecture doc keeps this branch's **Last updated** line and notes the merge.
- **Commits:** `fb92ed6` Merge branch 'client' into onboarding-fixes; `698926f` onboarding-fixes: architecture - client merged in, nothing architectural
- **Tests:** client 66 passed, api 526 passed.
- **Checked:** `tsc --noEmit` and tests after the merge.

### 2026-12-16: PR opened into `client`
- **Why:** review the onboarding work on its own while #75 is open. **Asked by:** the user, who chose `client` as the base (an exception to "every PR targets `main`").
- **Changed:** PR #76 `onboarding-fixes` → `client`. Merging it adds this work to #75, which then carries both functionalities into `main`.

### 2026-12-16: browser check of every flow; two display fixes
- **Why:** the user asked for the flows to be tested in the browser with the sample user. **Asked by:** the user.
- **Changed:**
  - The retry screen was white on white with an invisible "Reintentar" button: Tailwind doesn't scan `src/contexts`, so its classes were never generated. It uses inline styles now.
  - The 5-step bar's names overflowed the card. Only the current step shows its name now.
- **Commits:**
  - `829773d` onboarding-fixes: retry screen visible, 5-step bar fits the card
  - `6facdc3` onboarding-fixes: architecture - checked after the display fixes
- **Files:** `apps/client/src/contexts/UserContext.tsx`, `apps/client/src/app/onboarding/page.tsx`
- **Tests:** client 66 (unchanged).
- **Checked:** headless Chrome (Playwright, outside the repo) on the local stack, signing in through the Clerk form as `no-phone+clerk_test@example.com`. **33/33 checks passed**, and the user's state was restored after each run:
  - **One field missing (onboarded, no phone):**
    - sign-in → `/onboarding?step=phone&next=%2Fdashboard`, single-step page ("Completa tu perfil", "GUARDAR", no progress bar)
    - `/watchlist` → back to the phone step with `next=%2Fwatchlist`; `?step=budget` is corrected to `phone`
    - `123` → "Ingresa un número de teléfono válido", GUARDAR disabled
    - `55 1234 5678` → saved as `+525512345678`, back on `/watchlist`; `/dashboard` opens afterwards
  - **Two fields missing (no preferences row):**
    - → `?step=budget`; Next through accounts and time
    - reload keeps `?step=time`; browser Back → `accounts`
    - phone prefilled `55 1234 5678`; COMENZAR → `/dashboard`, preferences row recreated, phone kept
  - **Wrong or early steps:** `?step=alerts` without a phone → `?step=phone`; `?step=nope` → `?step=budget`.
  - **`/me` answering 500:** the retry screen on `/dashboard`; Reintentar with `/me` back → onboarding. `/privacy-policy` isn't redirected.
  - **New signup:**
    - → `?step=budget`; no amount → error; `$500` → accounts → time → phone
    - empty phone → "Ingresa tu número de teléfono"; `+972 52 345 6789` → alerts → COMENZAR → `/dashboard`
    - saved as `onboardingCompleted = true`, `+972523456789`, amount 500

### 2026-12-16: first version

- **Why:** migrated users have no phone number and were never asked for it, and the client was the only enforcement. **Asked by:** the user (URL steps, single-step redirect for one missing field, prefilled restart for several, English step names, phone before alerts, stacked on `client`).
- **Changed:**
  - `/me` adds `missingFields`.
  - Incomplete users get 403 "Onboarding incomplete" on player routes.
  - Onboarding has 5 URL steps, a single-step mode and prefill.
  - The client fails closed and redirects on the 403.
- **Commits:**
  - `9b24edd` onboarding-fixes: required onboarding fields enforced, steps in the URL
  - `99d99c4` onboarding-fixes: architecture - onboarding requirement in withAuth, missingFields, URL steps
- **Files:**
  - `packages/core/src/users/missing-fields.ts` (new)
  - `apps/api/lib/auth.ts` (check, `allowIncomplete`)
  - `apps/api/test/helpers.ts` (`createTestUser` makes complete users by default)
  - `apps/client/src/lib/onboarding.ts` (new)
  - `apps/client/src/contexts/UserContext.tsx`
  - `apps/client/src/app/onboarding/page.tsx`
- **Tests:**
  - core 706 → 712 (`missing-fields.test.ts`)
  - api 515 → 526 (onboarding requirement in `auth.test.ts`, `me` and `watchlist` route tests)
  - client 44 → 66 (`onboarding.test.ts`: redirect table, step parsing, `next`, prefill)
- **Checked:**
  - `pnpm lint`, `pnpm test`, `pnpm build`: all pass.
  - Live local API with the test user (onboarded, no phone; temporary Clerk session, revoked after): `GET /me` → `missingFields: ["phone"]`; `GET /api/watchlist`, `POST /api/comments` and the client's `/api/user/subscription` → 403 "Onboarding incomplete".

## Implementation

| Path | Role |
|---|---|
| `packages/core/src/users/missing-fields.ts` | `missingOnboardingFields`, `isOnboardingComplete`, `REQUIRED_ONBOARDING_STEPS` |
| `packages/core/src/users/format.ts` | `missingFields` in the `/me` response |
| `apps/api/lib/auth.ts` | 403 "Onboarding incomplete" in `withAuth`; `allowIncomplete`; `withRole` exempt |
| `apps/api/app/api/user/{me,onboarding,tracking}/route.ts` | `allowIncomplete: true` |
| `apps/client/src/lib/onboarding.ts` | Steps, modes, `onboardingRedirect`, `resolveStep`, `safeNext`, prefill, 403 body check |
| `apps/client/src/contexts/UserContext.tsx` | Redirect rule, fail-closed guard and retry screen, `/me` retries, fetch wrapper for the 403 |
| `apps/client/src/lib/user-retry.ts` | When `/me` is retried and how long to wait |
| `apps/client/src/lib/public-routes.ts` | Routes open without sign-in (Clerk middleware) |
| `apps/client/src/lib/api-proxy.ts` | `X-Client-IP` + `X-Client-Proxy-Key` for the client's calls to the API |
| `apps/api/lib/rate-limit.ts` | `clientIp` trusts `X-Client-IP` only with `CLIENT_PROXY_SECRET` |
| `apps/client/src/app/onboarding/page.tsx` | URL steps, phone step, single-step mode, prefill, `PATCH /me` save |

Commits (oldest first):
- `9b24edd` 2026-12-16 onboarding-fixes: required onboarding fields enforced, steps in the URL
- `7e1647c` 2026-12-16 onboarding-fixes: build log - first version
- `99d99c4` 2026-12-16 onboarding-fixes: architecture - onboarding requirement in withAuth, missingFields, URL steps
- `7c5d535` 2026-12-16 onboarding-fixes: build log - architecture update recorded
- `829773d` 2026-12-16 onboarding-fixes: retry screen visible, 5-step bar fits the card
- `e7bd89e` 2026-12-16 onboarding-fixes: build log - browser check and display fixes
- `6facdc3` 2026-12-16 onboarding-fixes: architecture - checked after the display fixes
- `fb92ed6` 2026-12-16 Merge branch 'client' into onboarding-fixes
- `698926f` 2026-12-16 onboarding-fixes: architecture - client merged in, nothing architectural
- `60a25f4` 2026-12-17 onboarding-fixes: per-player rate limit, /me retries, public unsubscribe
- `b5ed334` 2026-12-17 onboarding-fixes: architecture - per-player rate limit through the client, /me retries, public pages

## Verification

All workspaces type-check, test and build (2026-12-17): api 531, core 712, client 84, sports 269, worker 116, redis 40, db 2. Browser checks on the local stack: 33/33 (2026-12-16) and 17/17 for the rate-limit, `/me` and public-page fixes (2026-12-17); see the Changelog.

## Open issues & follow-ups

- PR #76 targets `client`. Merging it is a branch merge and needs the user's approval. If it isn't merged before #75, then after #75 merges: merge `main` in (with approval), `/verify`, `/pr-check`, and retarget #76 to `main`.
- Deploy: `CLIENT_PROXY_SECRET` on the API and the client (same value).
- Deploy order: API and client together. A client deployed alone uses its fallback (phone only); an API deployed alone returns 403 that the old client doesn't handle.
