# Rewards fixes: one attribution system (referral code and affiliate params saved by the proxy), feedback and availability fixes, missions grid

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `rewards-fixes` |
| **PR** | #78 → `client` |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `876c437` rewards-fixes: one attribution system - the proxy saves ref, var1, var2 and area as cookies, server routes send them |
| **Tests** | 2026-12-17 (full check of `57d1273`): all workspaces lint, test and build clean: client 158, api 532, core 713 (5 skipped), sports 269, worker 116 (32 skipped), redis 40, db 2; headless Chrome 15/15; signed-in client routes 7/7; 2026-12-17 (one attribution system): client 158, client build clean; 2026-12-17 (landing params): client 121, all workspaces lint and test clean; 2026-12-17 (second review): client 110, core 712 (5 skipped), api 531, all workspaces lint and test clean; client 56 → 68 (2026-12-17, first review); 2026-12-16: client 56, core 706 (5 skipped), api 515, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-16) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

Four gaps of the client gap list (4, 6, 15, 24) in the rewards screens: the referral code was only captured on `/sign-up`, so a friend who landed elsewhere lost it (and the code was never written to localStorage at all, see the evidence in the Changelog); a failed feedback submit cleared the form; any error from the rewards probe counted as "rewards unavailable"; and Caliente missions with no label showed as blank cards.

## Goals

1. `?ref=` from any landing page is saved under the same localStorage key the rewards context reads (`ref`), with a timestamp, and ignored after 30 days (gap 4).
2. `ref` is never appended to outbound URLs.
3. A failed feedback submit keeps the form and text and shows an error with retry (gap 6).
4. Only a missing API (404) is "unavailable"; temporary errors are retried (gap 15).
5. Unlabelled Caliente missions are hidden from the grid (gap 24).

## Non-goals

- No change to `POST /api/rewards/apply-referral` or to the rewards API.
- Does not change the invite link the rewards page shows (`{NEXT_PUBLIC_LA_NETA_ORGANIC_URL}&ref=CODE`), whose forwarding by the external site is unverified.

## Anti-goals

- `ref` must never be added to a link that leaves the app (it would leak the code to affiliate networks).
- A code captured by the previous version (a plain string) must not be lost.
- An expired code must not be applied to a new account.

## Design

### Attribution (`apps/client/src/lib/attribution.ts`)
One module for who brought a visitor: the player's invite code `ref` (rewards) and the affiliate params `var1`/`var2`/`area` (from #77). It replaced `capture-params.ts` (this branch) and `tracking-params.ts` (#77) on 2026-12-17; see the Changelog.
- **Saved by the proxy, not the browser:** `saveAttribution` in `src/proxy.ts` writes first-party cookies on the first request that carries the values, before any page, redirect or script can lose them. It reads Clerk's `redirect_url` too (`landingParams`): `auth.protect()` redirects a signed-out visit to a protected page before a cookie can be set, so its params are saved on the `/sign-in` request.
- **Affiliates:** `laneta_var1|var2|area`, 1 year, first click wins (`resolveTracking`, same rule as the API's `saveTracking`). Kept after sign-up: outbound bookmaker links read them (`useTrackingParams`). The client's `PATCH /api/user/tracking` route reads them from the request's cookies; the browser sends no values.
- **Invite code:** `laneta_ref` = `{code, savedAt}`, 30 days (`REF_TTL_MS`; `Max-Age` is what's left). A different code replaces it; the same code keeps its first `savedAt` (`resolveRef`), so a new user who taps the link again after signing up still counts as brought in by it. `parseStoredRef` ignores an older, unreadable or timestamp-less value.
- **Applying the code:** once rewards answers, `RewardsAvailabilityProvider` POSTs `/api/rewards/apply-referral` with no body when a code is waiting (`hasPendingRef`), one request at a time. The client's route decides (`refDecision`): only for a Clerk account created after the code was saved (`currentUser().createdAt`, 10 minutes of slack, `REF_SIGNUP_GRACE_MS`; not the DB row's `createdAt`, which a re-linked older row keeps). It clears the cookie when the API accepts the code, refuses it (400/409/422, `isRefRejected`) or the account is older; a 404 (route not ported) or a Clerk failure keeps it.
- **Older builds:** values saved in `localStorage` (`var1`, `var2`, `area`, `ref`) are moved into the cookies once by the same rules and deleted (`migrateLegacyStorage`).
- `/` redirects to `/sign-in` keeping `ATTRIBUTION_PARAMS` and dropping the rest (`pathWithParams`).

### Other fixes
- `src/lib/rewards-availability.ts`: 404 → `unavailable`; 401/403 → still checking; 429, 5xx and network errors → retry after 30 s (`isTemporaryFailure`); other 4xx → still checking, not retried.
- `src/app/api/rewards/proxy.ts` + `src/lib/proxy-body.ts`: the proxy reads the API's body as text and keeps its status; a non-JSON body becomes `{ success: false, error }` (a 2xx without JSON → 502). Before, `response.json()` threw on the API's HTML 404 for a missing route and the proxy answered 500.
- `FeedbackModal.tsx`: the form and text stay on failure; an error and a retry are shown.
- `src/lib/rewards-missions.ts`: Caliente missions without a label are filtered out of the grid.

## Changelog

### 2026-12-17: `client` merged in (build-log index conflict)
- **Why:** `client` moved on (#76, #77 and #87 merged into it) and PR #78 conflicted with it in the build-log index. **Asked by:** the user, who approved merging `client` into this branch.
- **Changed:** nothing in the code. The only conflict was `docs/build-log/README.md`, where both sides added rows; all rows are kept and this step's row was renumbered after `client`'s.
- **Commits:** `e05fceb` Merge client into this branch.
- **Checked:** `tsc --noEmit` and `vitest run` in `apps/client` after the merge.

### 2026-12-17: one attribution system: the proxy saves `ref`, `var1`, `var2`, `area`; server routes send them
- **Why:** after #77 merged, two systems handled link values (`capture-params.ts` here, `tracking-params.ts` from #77), with different storage and with capture in the browser, where values could be lost before the page's script ran and the referral new-account check could be skipped. **Asked by:** the user (the "ideal solution" plan, "do it in #78 in a new commit"); decisions: first click wins for affiliates, affiliate cookies kept after sign-up.
- **Changed:** before → after: capture in the browser (`QueryParamCapture`, `CaptureRefCode`, `useQueryParams`) into localStorage + cookies → the proxy saves all four as cookies, also from `redirect_url`; `ref` in `localStorage["ref"]` → cookie `laneta_ref`; the browser sent the values to `/api/user/tracking` and `/api/rewards/apply-referral` → the client's routes read the cookies (browser bodies ignored); the new-account check for a referral in the browser → in the apply-referral route, with Clerk's `currentUser()`; `ref` cleared by the route's response. Old localStorage values are migrated once. `CaptureRefCode.tsx`, `capture-params.ts`, `tracking-params.ts` and their tests removed.
- **Commits:** `876c437` rewards-fixes: one attribution system - the proxy saves ref, var1, var2 and area as cookies, server routes send them
- **Files:** `apps/client/src/lib/attribution.ts` (+ test), `src/app/api/attribution-routes.test.ts`, `src/proxy.ts`, `src/app/api/user/tracking/route.ts`, `src/app/api/rewards/apply-referral/route.ts`, `src/app/page.tsx`, sign-in/sign-up pages, `QueryParamCapture.tsx`, `RewardsAvailabilityContext.tsx`, `UserContext.tsx`, `useQueryParams.ts`, `useTrackingParams.ts`, `docs/architecture/current-architecture.md`
- **Tests:** client 161 → 158: the old capture tests replaced by `attribution.test.ts` (every old rule case kept, plus proxy saving of `ref` and from `redirect_url`, `resolveRef`, `refDecision`, migration) and route tests for apply-referral (accepted, refused, 404, older account, Clerk down, no code) and tracking (cookies sent, body ignored).
- **Checked:** `tsc --noEmit`, `vitest run`, `next build` in `apps/client`. Against `next dev` with curl: `/?ref=…&var1=…&var2=…&area=…&utm_source=x` sets the 4 cookies (1 year, 30 days for `ref`) and redirects to `/sign-in` without `utm_source`; a signed-out `/futbol?ref=…` redirects to `/sign-in?redirect_url=…`, and that request sets the cookies; a second partner's link with a stored partner and the same `ref` sets nothing; `apply-referral` signed out redirects to sign-in. Not checked: a signed-in referral end to end (no rewards API on `client`), the localStorage migration in a real browser.

### 2026-12-17: `client` merged in after `realtime-fixes` (#77)
- **Why:** #77 merged into `client` with its own affiliate-param capture (`src/lib/tracking-params.ts`: first click wins, var1 + var2 kept as one set, 1-year cookies set by the proxy), which conflicted with this branch's capture of the same params in `capture-params.ts`. **Asked by:** the user ("update the branches checked out from client after #77 and resolve conflicts").
- **Changed:** before → after: `var1`/`var2`/`area` are saved only by `captureTracking` (first click wins) instead of being overwritten by every link; `captureParams` → `captureRef`, which saves only `ref` (returns whether there was one). `landingParams` still feeds both, so params in Clerk's `redirect_url` reach the first-click rule too. `/` redirects to `/sign-in` keeping `ref` plus the affiliate params and dropping the rest (`pathWithParams` with a key list), matching #77's test that unrelated params are dropped. Rewards proxy imports both `apiProxyHeaders` and `proxyBody`. Build log: realtime-fixes takes row 39, this branch 40.
- **Commits:** merge `61fa07f` (Merge client into rewards-fixes (after #77)).
- **Files:** `apps/client/src/app/page.tsx`, `.../page.test.ts`, `src/lib/capture-params.ts`, `.../capture-params.test.ts`, `src/components/atoms/QueryParamCapture.tsx`, `src/components/atoms/CaptureRefCode.tsx`, `src/hooks/useQueryParams.ts`, `docs/architecture/current-architecture.md`, `docs/build-log/README.md`
- **Tests:** client 161 passing (`captureRef` replaces `captureParams`; the separate tracking-params test moved to #77's `tracking-params.test.ts`; new: root redirect keeps `ref` with the affiliate params, `pathWithParams` key list).
- **Checked:** `tsc --noEmit` and `vitest run` in `apps/client`. Not re-checked in a browser.

### 2026-12-17: `ref`, `var1`, `var2`, `area` kept through the sign-in redirect
- **Why:** checked in headless Chrome against `next dev`: `?ref=` was lost on `/` (server redirect to `/sign-in` without the query string) and on every page that needs sign-in (a signed-out visit lands on `/sign-in?redirect_url=<that URL>`; the capture read only top-level params, and new users then go to `/onboarding`, never back to the link). `var1`/`var2` were lost the same way. **Asked by:** the user ("fix the ref; var1/var2 should be included").
- **Changed:** before → after: `/` keeps its query string on the redirect (`pathWithParams`); the root capture, `CaptureRefCode` and `useQueryParams` read params inside `redirect_url` too (`landingParams`; any host, since behind a proxy Clerk may build it with an internal host; a top-level param wins); `CaptureRefCode` saves `var1`/`var2` as well.
- **Commits:**
  - `9ddff93` rewards-fixes: keep ref, var1, var2 and area when a landing page redirects to sign-in (gap 4)
  - `3a83e9d` rewards-fixes: architecture - landing params kept through the sign-in redirect
- **Files:** `apps/client/src/app/page.tsx`, `src/lib/capture-params.ts`, `.../capture-params.test.ts`, `src/components/atoms/QueryParamCapture.tsx`, `src/components/atoms/CaptureRefCode.tsx`, `src/hooks/useQueryParams.ts`, `docs/architecture/current-architecture.md`
- **Tests:** client 110 → 121 (`landingParams` 6, `pathWithParams` 3, tracking params 1, end-to-end capture through `redirect_url` 1).
- **Checked:** headless Chrome, fresh storage per page, `?ref=ABC123&var1=fb&var2=camp7&area=mx` on `/`, `/dashboard`, `/futbol`, `/event/123`, `/rewards`, `/watchlist`, `/privacy-policy`, `/sign-up`, `/sign-in`: all four values saved on each (before: lost on `/` and every protected page). `pnpm lint`, `pnpm test` (all workspaces; one run had a failed task, two reruns clean, likely the known timing-sensitive tests), client build.

### 2026-12-17: second review of #78 (repeat link, duplicate request, 404 drop, re-linked accounts, endless spinner)
- **Why:** a code review of #78 found:
  1. Opening the same invite link again rewrote `savedAt`, so a new user who tapped it after signing up looked like an older account and lost the referral.
  2. The apply-referral effect reran on every `user` refetch (e.g. after onboarding) while the POST was in flight; the legacy `processReferralSignup` would count the sign-up twice.
  3. A 404 from apply-referral (route not ported yet) deleted the code, though the rest of the branch treats 404 as "missing route".
  4. The capture time was compared with the DB row's `createdAt`, which an older row re-linked to a new Clerk sign-up (`linkOrCreateUserFromClerk`) keeps, so that person lost the referral.
  5. A 429/5xx/network error left the status "checking" and other 4xx answers left it there for good; `useRewards` kept `loading`, so `/rewards` showed a spinner forever.
  **Asked by:** the user ("fix all five and push to #78").
- **Changed:** before → after: (1) the same code keeps its first capture time; a different code replaces it; (2) one apply-referral request at a time, effect keyed on the user id; (3) only 400/409/422 drop the code; (4) compared with the Clerk account's `createdAt`; (5) temporary failures are a new `error` status (probed every 30 s, `/rewards` shows "No pudimos cargar tus recompensas"), other 4xx answers mean unavailable.
- **Commits:**
  - `bcfbede` rewards-fixes: keep a referral code's first capture time; drop it only on 400/409/422 (gap 4)
  - `2471a2e` rewards-fixes: send one apply-referral at a time; compare with the Clerk sign-up time (gap 4)
  - `0d7ee01` rewards-fixes: show an error on /rewards while the API fails, not an endless spinner (gap 15)
  - `d7420a4` rewards-fixes: architecture - Clerk sign-up time, one referral request, error status
- **Files:** `apps/client/src/lib/capture-params.ts`, `.../capture-params.test.ts`, `src/contexts/RewardsAvailabilityContext.tsx`, `src/lib/rewards-availability.ts`, `.../rewards-availability.test.ts`, `src/hooks/useRewards.ts`, `src/app/rewards/page.tsx`, `docs/architecture/current-architecture.md`
- **Tests:** client 108 → 110 (same code keeps its time, expired code re-captured); `isRefRejected` and status-mapping tests updated for the new rules.
- **Checked:** `pnpm lint` and `pnpm test` across all workspaces; `apps/client` production build. No browser check.

### 2026-12-17: review of #78 (proxy status, referral for new accounts only, rejected codes, retry rule)
- **Why:** review of #78 found:
  1. `apps/api` has no rewards routes yet and answers them with Next's HTML 404 (checked with `next dev` on `apps/api`: `404 text/html`, `JSON.parse` fails). The client proxy's `response.json()` threw on it and answered 500, which this branch retries every 30 s, so rewards never showed as unavailable and every tab probed forever.
  2. The legacy `processReferralSignup` only blocks self-referral and a second referral of the same user, not existing users; with `ref` captured on every page, two existing users opening each other's links would earn each other referral points.
  3. An unknown or own code (400) stayed saved and was re-sent on every app load for 30 days.
  4. `isTemporaryFailure` retried any 4xx except 401/403/404, against the design (429, 5xx, network only).
  5. The status table still said no PR.
  **Asked by:** the user ("fix them all on rewards-fixes").
- **Changed:** before → after: (1) the proxy keeps the API's status, a missing route stays 404 → "unavailable"; (2) a code is applied only when captured before the account was created (10 min slack), else dropped; a code without a timestamp is unreadable; (3) a 4xx other than 401/403/429 drops the code; (4) only 429, 5xx and network errors are retried; (5) PR #78 recorded.
- **Commits:**
  - `6b754ee` rewards-fixes: keep the API's status in the rewards proxy; retry only 429/5xx/network (gap 15)
  - `4b331e4` rewards-fixes: apply a referral code only to an account created after it was captured; drop rejected codes (gap 4)
  - `50046fa` rewards-fixes: architecture - proxy keeps API status, referral only for new accounts
- **Files:** `apps/client/src/lib/proxy-body.ts` (new), `.../proxy-body.test.ts` (new), `src/app/api/rewards/proxy.ts`, `src/lib/capture-params.ts`, `.../capture-params.test.ts`, `src/lib/rewards-availability.ts`, `.../rewards-availability.test.ts`, `src/contexts/RewardsAvailabilityContext.tsx`, `docs/architecture/current-architecture.md`
- **Tests:** client 56 → 68 (proxy body/status 4, `refAppliesToAccount` 5, `isRefRejected` 2, other 4xx not retried 1; the old-format test now expects null).
- **Checked:** `pnpm lint` (tsc) and `pnpm test` in `apps/client`; `apps/api` started with `next dev` and `GET /api/rewards/progress` answered `404 text/html`. Other workspaces untouched, not re-run. No browser check.

### 2026-12-16: latest `client` merged in
- **Why:** bring the branch up to date with its base, so it has `client`'s nested-button fix (WatchButton beside the selection button instead of inside it: hydration error on the event page) and the Google Translate guard. **Asked by:** the user ("update all of the branches that checked out from client").
- **Changed:** nothing in this branch's own behaviour. The architecture doc keeps this branch's **Last updated** line and notes the merge.
- **Commits:** `0d82846` Merge branch 'client' into rewards-fixes; `952ff1e` rewards-fixes: architecture - client merged in, nothing architectural
- **Tests:** client 56 passed.
- **Checked:** `tsc --noEmit` and tests after the merge.

### 2026-12-16: referral code captured on every page, 30-day expiry (gap 4)
- **Why:** `ref` was only captured on `/sign-up`. **Evidence for the investigation** (old repos, read-only): in laneta-client-main nothing ever wrote `localStorage['ref']` (`CaptureRefCode.tsx` saved only `area`; `UserContext.tsx` only read `ref`); the invite link there was `{NEXT_PUBLIC_LA_NETA_ORGANIC_URL}&ref=CODE` (`app/rewards/page.tsx:858`), a link to the external organic site, and laneta-lp-dev's `useQueryParams.ts` tracks only `var1`/`var2` and its CTAs go to `${APP_URL}/sign-up` with only those appended. So whether the external site forwards `ref` to `/sign-up` can't be proven from the repos. **Asked by:** the user.
- **Changed:** Capture moved to the root `QueryParamCapture`; storage `"CODE"` → `{code, savedAt}`; reader `readStoredRef` ignores codes older than 30 days and accepts the old plain string.
- **Commits:**
  - ``7a0bf67` rewards-fixes: capture ref on every page, with a 30-day expiry (gap 4)
  - `9f0cb06` rewards-fixes: save ref from invite link to localStorage (gap 4)
- **Files:** `apps/client/src/lib/capture-params.ts`, `.../capture-params.test.ts`, `components/atoms/QueryParamCapture.tsx`, `components/atoms/CaptureRefCode.tsx`, `contexts/RewardsAvailabilityContext.tsx`
- **Tests:** client 56 after (new tests: expiry boundary, old format, replace, unreadable values, remove expired)
- **Checked:** `pnpm lint`; `pnpm test` green (flaky worker test passed on re-run)

### 2026-12-16: gaps 6, 15, 24
- **Why:** Rewards screens lost user input or hid working rewards on a temporary error. **Asked by:** the user (gap list).
- **Changed:** Feedback keeps form and text and offers retry; only 404 is unavailable, temporary errors retry; unlabelled Caliente missions hidden.
- **Commits:**
  - ``9a4cb08` rewards-fixes: keep feedback form and text on failure, show error with retry (gap 6)
  - `b7bf12a` rewards-fixes: only a missing API is unavailable; retry temporary errors (gap 15)
  - `e20f20f` rewards-fixes: hide unlabelled Caliente missions from the missions grid (gap 24)
- **Files:** `FeedbackModal.tsx`, `rewards-availability.ts`, `rewards-missions.ts`, `RewardsAvailabilityContext.tsx`, `app/rewards/page.tsx`
- **Tests:** tests added in rewards-availability and rewards-missions
- **Checked:** `pnpm lint`, `pnpm test`

## Implementation

| Path | Role |
|---|---|
| `apps/client/src/lib/attribution.ts` | All attribution rules: proxy saving, cookies, invite-code decision, localStorage migration (replaced `capture-params.ts` and #77's `tracking-params.ts`) |
| `apps/client/src/components/atoms/QueryParamCapture.tsx` | Root layout: moves older builds' localStorage values into the cookies |
| `apps/client/src/contexts/RewardsAvailabilityContext.tsx` | Availability probe, applies the saved code |
| `apps/client/src/lib/rewards-availability.ts` | Probe status mapping and retry |
| `apps/client/src/lib/rewards-missions.ts` | Mission filtering |
| `apps/client/src/lib/proxy-body.ts` | Rewards proxy body and status for non-JSON API answers |
| `apps/client/src/app/api/rewards/proxy.ts` | Forwards the rewards routes to the API, keeping its status |

Commits, oldest first (`git log --no-merges client..HEAD`):

- `9f0cb06` 2026-12-16 rewards-fixes: save ref from invite link to localStorage (gap 4)
- `9a4cb08` 2026-12-16 rewards-fixes: keep feedback form and text on failure, show error with retry (gap 6)
- `b7bf12a` 2026-12-16 rewards-fixes: only a missing API is unavailable; retry temporary errors (gap 15)
- `e20f20f` 2026-12-16 rewards-fixes: hide unlabelled Caliente missions from the missions grid (gap 24)
- `7a0bf67` 2026-12-16 rewards-fixes: capture ref on every page, with a 30-day expiry (gap 4)
- `0d82846` 2026-12-16 Merge branch 'client' into rewards-fixes
- `952ff1e` 2026-12-16 rewards-fixes: architecture - client merged in, nothing architectural
- `6b754ee` 2026-12-17 rewards-fixes: keep the API's status in the rewards proxy; retry only 429/5xx/network (gap 15)
- `4b331e4` 2026-12-17 rewards-fixes: apply a referral code only to an account created after it was captured; drop rejected codes (gap 4)
- `50046fa` 2026-12-17 rewards-fixes: architecture - proxy keeps API status, referral only for new accounts
- `143feb9` 2026-12-17 rewards-fixes: build log - review fixes, PR #78
- `422d8bc` 2026-12-17 Merge client into rewards-fixes (after #76)
- `bcfbede` 2026-12-17 rewards-fixes: keep a referral code's first capture time; drop it only on 400/409/422 (gap 4)
- `2471a2e` 2026-12-17 rewards-fixes: send one apply-referral at a time; compare with the Clerk sign-up time (gap 4)
- `0d7ee01` 2026-12-17 rewards-fixes: show an error on /rewards while the API fails, not an endless spinner (gap 15)
- `d7420a4` 2026-12-17 rewards-fixes: architecture - Clerk sign-up time, one referral request, error status
- `b9564a0` 2026-12-17 rewards-fixes: build log - second review fixes
- `9ddff93` 2026-12-17 rewards-fixes: keep ref, var1, var2 and area when a landing page redirects to sign-in (gap 4)
- `3a83e9d` 2026-12-17 rewards-fixes: architecture - landing params kept through the sign-in redirect

## Verification

2026-12-17 (full check of `57d1273`, one attribution system):
- `/verify`: install (lockfile up to date), Prisma generate, `pnpm lint` (9 workspaces), `pnpm test` (client 158, api 532, core 713 with 5 skipped, sports 269, worker 116 with 32 skipped, redis 40, db 2), `pnpm build`: all pass.
- Headless Chrome (Playwright driving Chrome) against `next dev`, fresh browser per case, 15/15: `/?ref&var1&var2&area&utm_source` lands on `/sign-in` without `utm_source`, sets the 4 cookies, nothing in localStorage; a second partner's link changes nothing and the same `ref` keeps its `savedAt`; a different `ref` replaces it; a signed-out `/futbol?ref…` ends on sign-in with the values saved from `redirect_url`; an older build's localStorage values (`var1`, `var2`, `area`, `ref` with timestamp) are moved into the cookies and deleted; a partner already in the cookies wins over localStorage and a timestamp-less `ref` is dropped; a client-side navigation (`router.push('/terms-of-use?ref=…')`) saves the values; `/sign-up` and `/sign-in` render, and `?ref=` on sign-up is saved.
- Signed-in client routes with a real Clerk dev user (temporary session via the Backend API, revoked after) and a mock API on port 3099 standing in for the missing rewards route, 7/7: code saved after the account was created → dropped, API not called; saved before the account and API 200 → sent (`{"code":…}` from the cookie; the browser's body ignored), cookie cleared; API 400 → cleared; API 404 and 500 → kept; no code → nothing; `PATCH /api/user/tracking` sends the cookies' `var1`/`var2`/`area`, ignoring the browser's body.
- Seen, not from this branch: every page throws `a[c] is not a function` from the Microsoft Clarity tag (via Google Tag Manager, `layout.tsx`, unchanged vs `client`).

2026-12-17 (landing params): headless Chrome against `next dev`, 9 landing pages signed out: `ref`, `var1`, `var2`, `area` saved on each. `pnpm lint` and `pnpm test` clean in all workspaces (client 121); client builds.

2026-12-17 (second review): `pnpm lint` and `pnpm test` pass in all workspaces (client 110, core 712 with 5 skipped, api 531); `apps/client` builds.

2026-12-17: client tsc clean, 68 tests pass; `apps/api` (`next dev`) answers the missing `/api/rewards/progress` with `404 text/html`, which the proxy now passes on as 404. Other workspaces untouched.

`pnpm lint` and `pnpm test` pass on the branch (2026-12-16): client 56, core 706 (5 skipped), api 515, sports 269, worker 116 (32 skipped), redis 40, db 2. The worker `odds-email-gate` test and the api `user/me` rate-limit test are timing-sensitive and failed once each under load on an unchanged tree; they passed on re-run.

## Open issues & follow-ups

- Whether the external organic site (`NEXT_PUBLIC_LA_NETA_ORGANIC_URL`) forwards `?ref=` to `/sign-up` is unverified: it is outside the repos. A test click through the real link is needed; the global capture makes the app side independent of the landing page, but not of the site dropping the parameter.
- The new-account check runs in the client's server route (no longer in the browser), but not in the API: anyone calling the API's `apply-referral` directly skips it. When the rewards API is ported (#63/#64), `apply-referral` should refuse users created before the referral (the legacy `processReferralSignup` doesn't).
- Not checked in a browser: the probe showing "unavailable" with the real proxy, the `/rewards` error state, and the signed-in flow where `RewardsAvailabilityProvider` itself triggers apply-referral (the route was checked with a real Clerk user and a mock API, not the real rewards API, which isn't on `client`).
- The Microsoft Clarity tag throws `a[c] is not a function` on every page (not from this branch; worth checking the Clarity / Tag Manager setup).
- Checked 2026-12-17: a client-side navigation to a `?ref=` URL goes through the proxy and is saved.
- Not checked on Railway: the `redirect_url` Clerk builds behind the proxy (any host is accepted, so only its query string matters).
