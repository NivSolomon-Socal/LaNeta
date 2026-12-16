# Plan: onboarding steps in the URL and required fields enforced

Status: implemented on `onboarding-fixes` (stacked on `client`), 2026-12-16. Step names in English; phone step before alerts.

## Goal

A signed-in player can use La Neta only when every required onboarding field has a value. When something is missing:

- **More than one required field missing:** back to the start of onboarding, with the answers the user gave before already filled in.
- **Exactly one required field missing** (in practice the phone number): straight to that field's step.

Every onboarding step has its own URL (`/onboarding?step=<name>`). The rule is enforced in the client **and** in the API, so the API can't be used to get around it.

## Why now

- The phone number became required in onboarding (`onboarding` #20), but the column is new. **All 263 production users have no phone number** (checked 2026-12-16), and all of them have `onboardingCompleted = true`. After the switch to the new system, none of them would ever be asked for it.
- Testing locally with `no-phone+clerk_test@example.com` (Clerk development instance `daring-sponge-4037`; `onboardingCompleted = true`, no phone) confirmed it: the user lands on the dashboard with no prompt.

## Findings

### How onboarding works today

- `apps/client/src/app/onboarding/page.tsx` is one page with 4 steps kept in memory (`useState`). Reloading or pressing Back loses the step.
- The phone field is part of step 4 ("Alertas"), so there is no page of its own to send someone to.
- When `onboardingCompleted` is true, the page shows "LISTO, Ya completaste el setup", even if the phone number is missing.
- `GET /api/user/me` fills unanswered preferences with defaults (`amountToBet` 100, `timeToSpendMinutes` 60, ...). So the client can't tell "never answered" from "answered 100". The server has to say what's missing.
- `POST /api/user/onboarding` refuses users who already finished onboarding (400 "Onboarding already completed"). `PATCH /api/user/me` already accepts every onboarding field, phone included, so it can save missing answers for those users.

### Ways around onboarding

| # | Where | What happens today | Severity |
|---|---|---|---|
| 1 | **The guard lets users through when `/me` fails** (`apps/client/src/contexts/UserContext.tsx`) | If `/api/user/me` returns an error (500, 404, network), `user` is set to null. The guard blocks only when `user && !onboardingCompleted`, so the page renders in full | High |
| 2 | **Before Clerk has loaded** | While Clerk starts, `isSignedIn` is undefined and the guard doesn't block. The page briefly renders and can fire its API calls before the redirect | Low |
| 3 | **The API itself** (`apps/api`, `withAuth`) | No route checks onboarding or the phone number. A Clerk session token is enough to call `POST /api/comments`, the watchlist, `alerts/toggle` and `subscription` directly. The client's `/api/*` routes pass requests through. laneta-server worked the same way, so this isn't a regression | Medium |
| 4 | **The guard checks only `onboardingCompleted`** | No phone number → no redirect | High |

Side issue: the guard also blocks `/privacy-policy`, `/terms-of-use` and `/unsubscribe` for signed-in users who haven't finished onboarding.

### Checked and fine

- **Social sign-up (Google and others):** `/me` creates the user with `onboardingCompleted = false`, so they go to onboarding.
- **Opening a page directly:** the guard is in the root layout and wraps every page.
- **Live updates (`apps/worker` Socket.io):** connects with any Clerk token but only receives broadcast events and can't write. Low risk, left as is.
- **Telegram bot:** doesn't sign in to the app (it has its own `TelegramUser`). Out of scope.
- **Admin API:** controlled by roles (`withRole`). Admins aren't players and need no onboarding.

## Design

### 1. One step per URL

The phone number becomes its own step:

| # | `step=` | Collects | Required |
|---|---|---|---|
| 1 | `budget` | amount to bet | optional (default 100) |
| 2 | `accounts` | existing accounts | optional |
| 3 | `time` | time to spend | yes |
| 4 | `phone` | phone number + country | yes |
| 5 | `alerts` | alerts + email preferences | yes |

- "Next" and "Back" update `?step=` with `router.push`, so the browser's Back button and a reload keep the step.
- An unknown `step=`, or none at all, goes to the first step.
- Typing a later step (e.g. `?step=alerts`) before the earlier required steps are valid moves the user back to the first unfinished one.
- The `gtm_signup=1` sign-up tracking keeps `step=` in the URL instead of resetting it to `/onboarding`.

### 2. The server says what's missing: `missingFields`

`GET /api/user/me` gets a new field, `missingFields`: the required answers the user doesn't have, as step names.

- `phone`: `phoneNumber` is empty.
- `time` and `alerts`: the user has no `UserPreferences` row. Their columns have database defaults, so having the row means they were answered.

Calculated once in `packages/core` and used by both `/me` and the API check in section 6.

### 3. The redirect rule

One pure function, `onboardingRedirect(user, pathname)`, used by `UserContext`:

| User | Redirect |
|---|---|
| `onboardingCompleted = false` (new signup) | `/onboarding?step=budget`: full flow |
| Onboarded, **2 or more** fields missing | `/onboarding?step=budget`: full flow, **prefilled with the values given before** |
| Onboarded, **exactly 1** field missing | `/onboarding?step=<that step>&next=<page being opened>`: that step only |
| Nothing missing | No redirect |

Never redirected: `/sign-in`, `/sign-up`, `/onboarding`, `/privacy-policy`, `/terms-of-use`, `/unsubscribe`.

### 4. Single-step mode (an onboarded user missing one field, e.g. `?step=phone`)

- Only that step is shown, with no 5-step progress bar and a "GUARDAR" button.
- Saves through `PATCH /api/user/me` (`{ phoneNumber, phoneCountry }` for the phone), which already validates the number. Then it reloads the user and goes to `next`, or `/dashboard`.
- `next` is accepted only if it's a path on our own site (starts with `/`, not `//`), so it can't send users elsewhere.

### 5. Full flow with prefill (an onboarded user missing 2 or more fields)

- Starts at step 1, prefilled from `/me`:
  - the amount, matched to a preset when it equals one, otherwise a custom amount
  - the existing accounts
  - the time, matched to the closest option
  - the alert and email choices
  - the phone number, split into country and number
- Saves through `PATCH /api/user/me` (because `POST /onboarding` refuses onboarded users). New users still save through `POST /api/user/onboarding`, as today.
- The "LISTO" screen is shown only when `missingFields` is empty.

### 6. Enforce it in the API

`withAuth` checks it **by default for every player route**; the routes below opt out with `allowIncomplete: true`. A signed-in user whose onboarding isn't done, or who has `missingFields`, gets:

```json
HTTP 403
{ "success": false, "error": "Onboarding incomplete", "missingFields": ["phone"] }
```

Exempt routes:

| Routes | Why |
|---|---|
| `GET` / `PATCH /api/user/me` | Onboarding reads and saves through them |
| `POST /api/user/onboarding` | Completes onboarding |
| `PATCH /api/user/tracking` | Runs on the first `/me`, before onboarding |
| `/api/unsubscribe`, `/api/webhooks/*`, `/api/health` | Not player sessions |
| Public reads: events, sports, top events, reading comments | Open to signed-out visitors too |
| `/api/admin/*` | Checked by role (`withRole`) |

Blocked when incomplete: every other player route, such as posting, liking and reporting comments, the watchlist, `alerts/toggle`, `subscription` and rewards (when ported).

### 7. The client fails closed

- While `/me` is loading, protected pages render nothing. Before Clerk has loaded they still render, so the landing page stays server-rendered; an API call made in that moment gets the 403 (covers #2).
- If `/me` fails, protected pages show a "No pudimos cargar tu cuenta / Reintentar" screen instead of the page (fixes #1).
- A 403 "Onboarding incomplete" from any API call redirects to the right step using `missingFields` (a user who gets past the guard is still sent back).

## Files and branches

| Where | Change | Branch |
|---|---|---|
| `packages/core/src/users/` (`format.ts`, new `missing-fields.ts`) + tests | `missingFields` calculation and the `/me` field | `onboarding-fixes` |
| `apps/api/lib/auth.ts` + tests | Check on by default, `allowIncomplete` opt-out, 403 response | `onboarding-fixes` |
| `apps/api/app/api/**/route.ts` | Mark the exempt routes | `onboarding-fixes` |
| `apps/client/src/lib/onboarding.ts` (new) + tests | Step list, `onboardingRedirect`, `?step=` parsing, prefill mapping, safe `next` | `onboarding-fixes` |
| `apps/client/src/contexts/UserContext.tsx` | Use `onboardingRedirect`; fail closed; allowed paths | `onboarding-fixes` |
| `apps/client/src/app/onboarding/page.tsx` | `?step=` in the URL, phone as its own step, single-step mode, prefill, `PATCH` save for onboarded users | `onboarding-fixes` |
| Client fetch helper(s) in `apps/client/src/services/` / `lib/` | Redirect on 403 "Onboarding incomplete" | `onboarding-fixes` |

**Branch (decided 2026-12-16):** everything is on `onboarding-fixes`, stacked on `client` (which holds `apps/client` and has an open PR into `main`). No PR until `client` merges; then `main` is merged in and the PR targets `main`. Until the API change is deployed, the client treats a missing `missingFields` as "only `phone` when the phone number is empty".

## Verification

### Unit tests

- `missingFields`: no phone; no preferences row; both; nothing missing.
- `withAuth` `requireComplete`: 403 for each blocked group; pass for each exempt route; pass when complete.
- `onboardingRedirect`: every row of the redirect table, and the never-redirected paths.
- `?step=` parsing: unknown values, skipping ahead.
- Prefill mapping: preset vs custom amount, closest time option, phone split.
- `next`: rejects `//evil.com`, `https://...` and other non-relative values.

`/verify` on both branches.

### By hand (local, `laneta_dev`)

With `no-phone+clerk_test@example.com` (`onboardingCompleted = true`, no phone):

1. Sign in → `/onboarding?step=phone`.
2. Open `/dashboard` directly → sent back to the phone step.
3. Invalid number → Spanish error; valid number → saved as E.164, lands on the dashboard.
4. Sign in again → no redirect.
5. Before step 3, `POST /api/comments` with the user's token (curl) → 403 "Onboarding incomplete".

Then delete the user's `UserPreferences` row and sign in → `/onboarding?step=budget`, phone already filled.

With a brand-new signup: the normal 5-step flow; Back and reload keep the step.

With the API stopped: a protected page shows the "Reintentar" screen, not the page.

## Out of scope

- Phone verification by SMS (the number stays unverified and not unique, as today).
- Socket.io connections without a check (receive-only).
- The Telegram bot.

## Decisions

- Step names in English (`?step=phone`) (user, 2026-12-16).
- Phone step before alerts (user, 2026-12-16).
- Implemented on `onboarding-fixes`, stacked on `client` (user, 2026-12-16).
