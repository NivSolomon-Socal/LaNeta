# Realtime fixes: notifications per user, fresh socket token on every connect, affiliate params kept on the app root

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `realtime-fixes` |
| **PR** | #77 → `client` |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `bae5b15` realtime-fixes: build log and architecture - first affiliate click wins |
| **Tests** | client 44 → 50 (2026-12-16) → 54 (2026-12-17) → 94 after merging `client` → 112 → 123 (2026-12-17); core 713 and api 532 pass (2026-12-17, first-click change) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

Two gaps found in the client review, each checked in the code before the fix:
- Notifications were stored in `localStorage` under one shared key, `laneta_notifications`. After user A signed out and user B signed in on the same browser, B saw A's notifications, and B's list was saved over A's.
- The socket was created once with the Clerk token fetched at that moment (`auth: { token, clerkId }`). Socket.io reuses that object on automatic reconnects, so a reconnect after the token expired was refused. If the first `getToken()` returned null, no socket was created at all.

## Goals

1. Each user's notifications are stored under their own key and never shown to, or saved under, another user.
2. Signing out or changing user clears the list on screen.
3. Every connection attempt, reconnects included, sends a fresh token.
4. A connection the worker refused is retried, so live updates don't stop until a reload.

## Non-goals

- Gap numbers not listed here (handled elsewhere).
- Moving notifications to the server: they stay in the browser.

## Anti-goals

- The old shared key must not leak into a user's list: it is deleted, not migrated.
- A list loaded for one user must never be written under another user's key, even for one render between a user change and the reload.

## Design

### Notification storage (`src/lib/notification-storage.ts`)
`notificationsKey(userId)` is `laneta_notifications:<clerkId>`. `loadUserNotifications` returns `[]` for a missing, corrupt or non-array value. `saveUserNotifications` keeps the first `max` (50) items and ignores storage errors. `removeLegacyNotifications` deletes the old shared key.

### Provider (`src/contexts/SocketContext.tsx`)
- State is `{ owner, items }`. The list given to the app is `items` only when `owner` equals the current user (`clerkId` of the signed-in user), otherwise an empty list.
- An effect on the user id removes the legacy key and loads that user's list (an empty one when signed out).
- The save effect writes only when `owner` equals the current user.

### Socket auth (`src/lib/socket-auth.ts`)
`buildSocketAuth(getToken, clerkId)` returns the function form of the socket.io `auth` option. It calls `getToken()` for each attempt and answers `{ token, clerkId }`; if `getToken()` fails it answers `{ clerkId }` and the worker refuses the connection. `connect()` no longer waits for a token before creating the socket.

`retryRefusedConnections(socket)` covers refusals: socket.io reconnects by itself after a dropped transport, but never after the server refuses a connection (`socket.active` turns false). On such a `connect_error` it calls `socket.connect()` after 1s, 2s, 4s … up to 30s, one retry at a time; each attempt calls the `auth` function again, so it fetches a new token. A successful connect resets the delay; the provider stops it on cleanup (sign-out, user change, unmount).

## Calls made by Claude

- The legacy key is deleted, not migrated to the first user who signs in, because there is no way to know whose notifications it holds (2026-12-16).
- A failed token fetch sends the connection without a token instead of cancelling it (2026-12-16); the refusal is retried by `retryRefusedConnections` (2026-12-17). The first version said socket.io retries it, which was wrong.
- Refused connections are retried without limit, with the delay capped at 30s, because a signed-in user should always get live updates back; sign-out ends the retries (2026-12-17).
- Affiliate attribution is first click wins, in the browser and on the server, and `var1` + `var2` are one set: the server already called itself first-touch, and the click id on outbound Caliente links before sign-up is then the one saved on the account. Last click would be a change to `resolveTracking` only (2026-12-17, approved by the user).
- `area` follows the same rule (fills only while empty, never from a second partner's link), so it can't be paired with another partner; `referredBy` keeps a referral code saved at sign-up (2026-12-17).
- `CaptureRefCode.tsx` changed here although #78 also edits it: leaving it would overwrite `area` on sign-in/up. Expected conflict, noted on #78 (2026-12-17, approved by the user).
- The provider and `connect()` have no unit test: no React test setup exists in the client; the two helpers are tested (2026-12-16).

## Changelog

### 2026-12-17: first affiliate click wins, partner kept as one set
- **Why:** before sign-up a second affiliate link overwrote the stored values, so the later partner got the credit; a partial link (e.g. only `var1`) mixed two partners (one partner's network with another's click id). The server also filled each field on its own, so an account with one value could be completed from another partner. **Asked by:** the user ("check if this case can happen", then "go ahead" with first click wins, then option 1 for `CaptureRefCode`).
- **Changed:** before: last link wins in the browser, each value replaced on its own; server fills each empty field. After:
  - `resolveTracking` (`src/lib/tracking-params.ts`): a stored partner (`var1`/`var2`) is kept and the link ignored; with no partner stored, the link's `var1` and `var2` are taken together; `area` fills only while empty.
  - Browser: `captureTracking` reads the stored set (partner from localStorage when it has one, else from the cookies, never half from each), applies the rule and writes the result to both stores, so cookies the proxy set for a later link are corrected. Used by `useQueryParams` and `CaptureRefCode` (which overwrote `area` on sign-in/up; found in the browser check).
  - Proxy: reads the request's cookies and writes only what the rule adds.
  - API: `saveTracking` writes `clickId` and `network` together, only while the user has neither; `referredBy` fills only then and only while empty. `PATCH /api/user/tracking` answers "Tracking already set" when either is set (laneta-server: only when both were).
- **Commits:**
  - `1af72fc` realtime-fixes: first affiliate click wins, partner kept as one set
  - `5f139c0` realtime-fixes: sign-in/up pages keep the first affiliate area
  - `bae5b15` realtime-fixes: build log and architecture - first affiliate click wins
- **Files:** `apps/client/src/lib/tracking-params.ts` (+ test), `apps/client/src/hooks/useQueryParams.ts`, `apps/client/src/proxy.ts`, `apps/client/src/components/atoms/CaptureRefCode.tsx`, `packages/core/src/profile/service.ts` (+ test), `apps/api/app/api/user/tracking/route.ts` (+ test)
- **Tests:** client 112 → 123 (`resolveTracking` 7, proxy with existing cookies 2, browser store 6 rewritten); core: the test that asserted per-field filling rewritten, one added (an account with only a network isn't completed); api: "already set" with only `clickId`. Full suites: core 713, api 532, client 123.
- **Checked:** `tsc --noEmit` in all three. Chrome against the local client and API: link X then link Y → browser and cookies keep X, sign-in sends X, the account is saved with X (`area` included, after the `CaptureRefCode` fix; before it, `area` came from Y); X then `?var1=Y` → nothing mixed; partner X only in localStorage (visitor from before cookies) then link Y → X kept and the cookies corrected; a single link still saves as before. 7/7, temp Clerk users deleted.

### 2026-12-17: notifications and reconnect checked in the browser (no code change)
- **Why:** the two manual checks left before merging #77. **Asked by:** the user ("help me test the notification checks too", "can you check it by yourself?").
- **Checked:** one Chrome profile against the local client, API and worker with Clerk dev (users signed in with sign-in tickets, onboarding marked done in the local database). (1) User A got a broadcast: bell badge 1, stored under `laneta_notifications:<A>`. After sign-out, user B on the same browser: empty bell, B's key empty, A's list kept under A's key, the old shared key gone. (2) With B signed in, the worker was stopped for 70s (longer than the 60s Clerk token) and restarted, page not reloaded: one new socket connection, B shown online again, and the next broadcast reached B's bell. 9/9 checks passed.

### 2026-12-17: affiliate params kept on links to the app root, 1-year cookies
- **Why:** `/` redirected on the server to `/sign-in` without the query string, so `var1` (network), `var2` (click id) and `area` on a link like `/?var1=…&var2=…` were dropped before `QueryParamCapture` could save them in the browser: the user was never attributed. The old client had the same bug. **Asked by:** the user ("fix the problem: affiliate attribution is lost on links to the app root … tests … save the cookies for a year").
- **Changed:** before: params only in `localStorage`, saved in the browser after the page loaded; the root redirect dropped them. After: the root redirect keeps `var1`/`var2`/`area` (`withTrackingParams`); `src/proxy.ts` saves any of them found in a request URL as first-party cookies `laneta_var1|var2|area` (1 year, `Path=/`, `SameSite=Lax`, `Secure` over https) before any redirect; `useQueryParams` also writes the 1-year cookie; `useTrackingParams` and the `/api/user/tracking` call in `UserContext` read `localStorage`, then the cookie. There were no cookies before, so "a year" is the lifetime of the new cookies; `localStorage` has no expiry.
- **Commits:**
  - `bf81d1a` realtime-fixes: keep affiliate params on links to the app root, 1-year cookies
  - `07035db` realtime-fixes: build log and architecture - affiliate params on the app root, 1-year cookies
- **Files:** `apps/client/src/lib/tracking-params.ts` (+ test), `apps/client/src/app/page.tsx` (+ test), `apps/client/src/proxy.ts`, `apps/client/src/hooks/{useQueryParams,useTrackingParams}.ts`, `apps/client/src/contexts/UserContext.tsx`
- **Tests:** client 94 → 112 (`tracking-params.test.ts` 15: redirect target, 1-year `Set-Cookie` on a real `NextResponse` for a root request, no cookie without params, cookie read/write, localStorage-then-cookie, blocked localStorage; `app/page.test.ts` 3).
- **Checked:** `tsc --noEmit`, `pnpm test` in `apps/client`. Not checked in a browser: the proxy's `clerkMiddleware` wrapper itself isn't unit tested (the cookie helper it calls is, on a real `NextResponse`).
- **Not changed:** `CaptureRefCode.tsx` (also edited on `rewards-fixes` #78). Changed later the same day, see the first-click entry.
- **Browser check (2026-12-17, no code change):** Chrome against the local client and API with Clerk dev: the root link lands on `/sign-in` with the params, 3 cookies expiring in 365 days, values in `localStorage`; no params → plain `/sign-in`, no cookies. A new sign-up (email + code `424242`) and a sign-in of an existing Clerk user without a database row both sent `PATCH /api/user/tracking` (200) and the row got `network = caliente`, `clickId = abc123`, `referredBy = REF9`. Test users deleted from Clerk afterwards.

### 2026-12-17: latest `client` merged in (after #76)
- **Why:** bring the branch up to date with `client` after #76 merged. **Changed:** nothing in this branch's own behaviour.
- **Commits:** `1ffc162` Merge client into realtime-fixes (after #76)

### 2026-12-17: retry refused connections (review of #77)
- **Why:** review of #77 found that socket.io gives up for good when the worker refuses a connection (middleware error), so a failed `getToken()` on a reconnect (Clerk network error, laptop waking from sleep) left live updates off until a reload. The build log claimed socket.io retried it. **Asked by:** the user ("go ahead with 1-4" after the review).
- **Changed:** before: a refused connection stayed closed. After: `retryRefusedConnections` reconnects it with a growing delay (1s … 30s) and a new token. Docs: PR #77 recorded, the wrong retry claim fixed, sign-out wording made exact (the list is hidden, the user's stored list stays in their own key).
- **Commits:**
  - `1eb88ba` realtime-fixes: retry socket connections the server refused (gap 14)
  - `df01253` realtime-fixes: build log and architecture - retry refused connections, PR #77
- **Files:** `apps/client/src/lib/socket-auth.ts`, `apps/client/src/lib/socket-auth.test.ts`, `apps/client/src/contexts/SocketContext.tsx`
- **Tests:** client 50 → 54 (`retryRefusedConnections`: growing capped delay, reset after connect, transport errors left to socket.io, one retry at a time and stop).
- **Checked:** `tsc --noEmit`, `pnpm test` in `apps/client`. A one-off script against a real socket.io 4 server and client (same middleware shape as the worker): a first attempt with no token was refused and then retried and connected; after every issued token was invalidated and the transport dropped, the reconnect sent a new token and connected (tokens sent: none, `t1`, `t2`). Not committed. Still no browser check with Clerk.

### 2026-12-16: latest `client` merged in
- **Why:** bring the branch up to date with its base, so it has `client`'s nested-button fix (WatchButton beside the selection button instead of inside it: hydration error on the event page) and the Google Translate guard. **Asked by:** the user ("update all of the branches that checked out from client").
- **Changed:** nothing in this branch's own behaviour. The architecture doc keeps this branch's **Last updated** line.
- **Commits:** `e85ca3a` Merge branch 'client' into realtime-fixes
- **Tests:** client 50 passed.
- **Checked:** `tsc --noEmit` and tests after the merge.

### 2026-12-16: first version (gaps 3 and 14)
- **Why:** the two gaps above. **Asked by:** the user.
- **Changed:** see Design; before → after as listed under Why.
- **Commits:**
  - `cf97108` realtime-fixes: store notifications per user and clear on sign-out/user change (gap 3)
  - `61849cb` realtime-fixes: fetch a fresh auth token on every socket connection attempt (gap 14)
- **Files:** `apps/client/src/contexts/SocketContext.tsx`, `apps/client/src/lib/{notification-storage,socket-auth}.ts`
- **Tests:** client 44 → 50 (`notification-storage.test.ts` 4, `socket-auth.test.ts` 2).
- **Checked:** `pnpm lint` (tsc) and `pnpm test` in `apps/client`. No browser check.

## Implementation

| Path | Role |
|---|---|
| `apps/client/src/lib/notification-storage.ts` | per-user key, load, save, legacy key removal |
| `apps/client/src/lib/socket-auth.ts` | `buildSocketAuth`, `retryRefusedConnections` |
| `apps/client/src/contexts/SocketContext.tsx` | owner-tagged notification state, load/save effects, function-form `auth` |
| `apps/client/src/lib/tracking-params.ts` | tracked params, 1-year cookie, root redirect target, `resolveTracking` (first click wins, partner as one set), browser store read/write |
| `apps/client/src/app/page.tsx`, `apps/client/src/proxy.ts` | root redirect keeps the params; proxy saves them as cookies |

Commits (oldest first): `cf97108`, `61849cb` (2026-12-16).
- `e85ca3a` 2026-12-16 Merge branch 'client' into realtime-fixes
- `1eb88ba` 2026-12-17 realtime-fixes: retry socket connections the server refused (gap 14)
- `df01253` 2026-12-17 realtime-fixes: build log and architecture - retry refused connections, PR #77
- `1ffc162` 2026-12-17 Merge client into realtime-fixes (after #76)
- `bf81d1a` 2026-12-17 realtime-fixes: keep affiliate params on links to the app root, 1-year cookies
- `07035db` 2026-12-17 realtime-fixes: build log and architecture - affiliate params on the app root, 1-year cookies
- `1af72fc` 2026-12-17 realtime-fixes: first affiliate click wins, partner kept as one set
- `5f139c0` 2026-12-17 realtime-fixes: sign-in/up pages keep the first affiliate area
- `bae5b15` 2026-12-17 realtime-fixes: build log and architecture - first affiliate click wins


## Verification

Client 123, core 713, api 532 tests pass and tsc is clean (2026-12-17, after the first-click change; browser check 7/7). Affiliate fix checked in Chrome with Clerk, sign-up and sign-in; notifications per user and reconnect after a 70s drop checked in Chrome (2026-12-17, see Changelog). Reconnect paths checked against a real socket.io server and client (2026-12-17, see Changelog).

## Open issues & follow-ups

- #78 (`rewards-fixes`) adds `captureParams`, which writes `area` from the URL in `CaptureRefCode` and `QueryParamCapture`. Merging it as is would bring back the `area` overwrite: whichever of #77/#78 merges second keeps #78's `ref` handling and drops its `area` write (comment on #78).
- A signed-out visitor who follows an affiliate link to a page behind sign-in still loses the params (Clerk's redirect runs first and puts them inside `redirect_url`).

- Sign-out hides the list; the user's own stored list stays in `localStorage` under their key (readable in dev tools on that browser), by design.
- Notifications saved by older builds under the shared key are lost (deleted on first load).
- PR #77 targets `client`.
