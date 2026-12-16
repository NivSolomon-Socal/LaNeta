# Rewards fixes: referral code captured on every page, feedback and availability fixes, missions grid

| | |
|---|---|
| **Status** | 🔵 branch only (no PR yet; will target `client`) |
| **Branch** | `rewards-fixes` |
| **PR** | none |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-16 |
| **Last logged commit** | `952ff1e` rewards-fixes: architecture - client merged in, nothing architectural |
| **Tests** | client 56, core 706 (5 skipped), api 515, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-16) |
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

### Referral capture (`apps/client/src/lib/capture-params.ts`)
- `captureParams(params, storage, now?)` saves `area` as is and `ref` as `{"code","savedAt"}` JSON under `localStorage["ref"]` (`REF_STORAGE_KEY`); a newer link replaces an older code; an empty or blank `ref` saves nothing.
- `parseStoredRef(raw, now)`: the code while `now - savedAt <= 30 days` (`REF_TTL_MS`); null when older, unreadable or incomplete; a plain string (old format) counts as a code with no known age and is kept.
- `readStoredRef(storage, now?)` reads it and removes an expired or unreadable value.
- **Where it runs:** the root layout already mounts `QueryParamCapture`; it now also calls `captureParams(window.location.search)` on mount, so any landing page stores `ref`. `CaptureRefCode` on `/sign-in` and `/sign-up` stays, for Clerk redirects that drop the query. `useQueryParams.appendQueryParams` tracks only `var1`, `var2`, `area`, so `ref` is not forwarded.
- **Reader:** `RewardsAvailabilityProvider` applies `readStoredRef(localStorage)` through `POST /api/rewards/apply-referral` once rewards is available, and removes the key on success.

### Other fixes
- `src/lib/rewards-availability.ts`: 404 → `unavailable`; 401/403 → still checking; 429, 5xx and network errors → retry after 30 s (`isTemporaryFailure`).
- `FeedbackModal.tsx`: the form and text stay on failure; an error and a retry are shown.
- `src/lib/rewards-missions.ts`: Caliente missions without a label are filtered out of the grid.

## Changelog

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
| `apps/client/src/lib/capture-params.ts` | Referral/area capture, 30-day expiry, reader |
| `apps/client/src/components/atoms/QueryParamCapture.tsx` | Root-layout capture on every page |
| `apps/client/src/contexts/RewardsAvailabilityContext.tsx` | Availability probe, applies the saved code |
| `apps/client/src/lib/rewards-availability.ts` | Probe status mapping and retry |
| `apps/client/src/lib/rewards-missions.ts` | Mission filtering |

Commits, oldest first (`git log --no-merges client..HEAD`):

- `9f0cb06` 2026-12-16 rewards-fixes: save ref from invite link to localStorage (gap 4)
- `9a4cb08` 2026-12-16 rewards-fixes: keep feedback form and text on failure, show error with retry (gap 6)
- `b7bf12a` 2026-12-16 rewards-fixes: only a missing API is unavailable; retry temporary errors (gap 15)
- `e20f20f` 2026-12-16 rewards-fixes: hide unlabelled Caliente missions from the missions grid (gap 24)
- `7a0bf67` 2026-12-16 rewards-fixes: capture ref on every page, with a 30-day expiry (gap 4)
- `0d82846` 2026-12-16 Merge branch 'client' into rewards-fixes
- `952ff1e` 2026-12-16 rewards-fixes: architecture - client merged in, nothing architectural

## Verification

`pnpm lint` and `pnpm test` pass on the branch (2026-12-16): client 56, core 706 (5 skipped), api 515, sports 269, worker 116 (32 skipped), redis 40, db 2. The worker `odds-email-gate` test and the api `user/me` rate-limit test are timing-sensitive and failed once each under load on an unchanged tree; they passed on re-run.

## Open issues & follow-ups

- Whether the external organic site (`NEXT_PUBLIC_LA_NETA_ORGANIC_URL`) forwards `?ref=` to `/sign-up` is unverified: it is outside the repos. A test click through the real link is needed; the global capture makes the app side independent of the landing page, but not of the site dropping the parameter.
- `QueryParamCapture` reads `window.location.search` on first mount only; a client-side navigation to a `?ref=` URL is not captured (`CaptureRefCode` covers sign-in/up).
