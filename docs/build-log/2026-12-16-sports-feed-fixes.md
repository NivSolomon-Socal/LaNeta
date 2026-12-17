# Sports feed fixes: zone-less times read as UTC, stale responses ignored

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `sports-feed-fixes` |
| **PR** | [#81](https://github.com/NivSolomon-Socal/LaNeta/pull/81) → `client` |
| **Dates** | started 2026-12-16 · PR opened 2026-12-16 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `c702f14` sports-feed-fixes: architecture - review follow-ups and live feed check |
| **Tests** | client 132 at `5cec68b` (2026-12-17); whole repo at `466b17e`: api 531, core 712, sports 269, worker 116, redis 40, db 2, client 93 (2026-12-17) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

The odds feed's event times can come without a zone ("2026-12-16 02:00:00", UTC). `new Date()` reads those as the browser's local time, so kick-off times were shifted by the viewer's offset (gap 7). The sport, top-events and odds hooks also let a slow older response overwrite a newer one, and a refresh showed the loading skeleton again (gaps 18, 19).

## What we verified (2026-12-16)

- The `start_time` of the dashboard's top events (`NeutralGame`) and of the event page (`NeutralEventMarkets`) is the feed's `start_time` passed through unchanged: `toNeutralEvent` / `toNeutralHotGame` / `eventMarkets` in `packages/sports/src/odds-feed/` copy `event.start_time`, `game.event_start_time` and `ev.start_time`. The neutral-format check (`packages/sports/src/neutral.ts`) only requires a string. The sports-service provider returns its vendor's bodies unchanged.
- That is the same raw field `apps/client/src/services/caliente.ts` already read, so it has the same zone as the case gap 7 fixed. No code or type in the repo, or in the old repos, says the feed always sends a zone; the fixtures and tests all use `Z`, which is why a zone can't be assumed either.
- `parseFeedTime` leaves any time that has a `Z` or an offset unchanged, so using it everywhere is safe whichever form the feed sends.

## What we verified (2026-12-17)

- Live feed through the local API: `/api/sports/match-markets/FOOT` sends zone-less times (`2026-12-17T18:00:00`, 200 of 200 events) with `ev_timezone: "Europe/London"`. `/api/top-events` sends the same games with `Z` (5 games compared, identical clock times), so the zone-less times are UTC.
- In December London time equals UTC, so this check can't tell UTC from London time. Not yet observed during British summer time (from 2027-03-28).

## Goals

1. A zone-less feed time is shown as the same instant in every browser time zone, on the sport pages, the dashboard and the event page.
2. An outdated sport, top-events or odds answer never replaces a newer one, nor clears its loading state.
3. A background refresh of the dashboard odds or the rewards page doesn't bring back the loading skeleton.

## Non-goals

- The comment-sort race: it moved to `comments-fixes` (same gap 19), which owns `CommentSection.tsx`.
- `apps/client/src/app/event/[eventId]/event-markets-client.tsx`: not edited (another branch changes it). `toEventPageData` already gives it an ISO string.

## Anti-goals

- A time with an explicit zone must never be moved.
- An unparseable or missing time must never throw.

## Design

### Feed times (`src/lib/feed-time.ts`)

`parseFeedTime(value)`: a time without a zone is UTC; a bare date is UTC midnight; `Z`, offsets (`-06:00`, `-0600`) and zone names (`UTC`, `GMT`) are kept. A missing or non-string value gives an Invalid Date, and a zone-less value whose UTC reading doesn't parse falls back to `new Date(value)`, so it never throws. Used by:
- `services/caliente.ts`: `startTime` of both event transforms.
- `lib/sports-format.ts` `hotGameToEvent`: `startTime` of top events.
- `lib/sports-format.ts` `toEventPageData`: `event.start_time` becomes a UTC ISO string (a value that doesn't parse stays as it was), so the event page's `new Date(event.start_time)` and the `startTime` / `eventDate` props it passes on are right.

### Stale responses (`src/lib/latest-request.ts`)

`createLatestGuard()`: `start()` returns `isCurrent()`; `cancel()` outdates every pending request. `useCalienteEvents`, `useTopEvents` and `useEventOdds` start a request, drop its result and error if it isn't current, set `loading` false only if it is, and cancel on unmount. `useEventOdds` also clears `loading` and `error` when its `eventId` becomes null, so a request cut off that way can't leave it loading.

### Loading state

`useAllSportsEventsWithOdds` and `useRewards` set `loading` only before the first load. When the signed-in user's id changes, `useRewards` clears progress, tasks and referral, sets `loading` again, and drops answers that finish after the change.

## Calls made by Claude

- `toEventPageData` normalises `start_time` itself instead of editing `event-markets-client.tsx`, because `markets-display-fixes` edits that file (2026-12-16).
- Applied `parseFeedTime` to the dashboard and event page although the feed's zone wasn't proven, because it can't change a time that has a zone (2026-12-16). The live check on 2026-12-17 found zone-less times on the sport endpoints.
- Review follow-ups: zone names count as a zone and a failed UTC reading falls back to `new Date(value)`; `useRewards` also ignores answers from a previous user, beyond resetting its state (2026-12-17).

## Changelog

### 2026-12-17: `client` merged in (build-log index conflict)
- **Why:** `client` moved on (#76, #77 and #87 merged into it) and PR #81 conflicted with it in the build-log index. **Asked by:** the user, who approved merging `client` into this branch.
- **Changed:** nothing in the code. The only conflict was `docs/build-log/README.md`, where both sides added rows; all rows are kept and this step's row was renumbered after `client`'s.
- **Commits:** `8f9e35f` Merge client into this branch.
- **Checked:** `tsc --noEmit` and `vitest run` in `apps/client` after the merge.

### 2026-12-17: checked in the browser against the base branch
- **Why:** confirm the PR's changes in the running app. **Asked by:** the user ("run the app and check the flows also by yourself").
- **Changed:** nothing in the code. Steps for testers are in the [PR #81 UI test flows](https://claude.ai/artifact/EfWtia9EMyrbXrQxfefSxE) doc.
- **Checked:** production builds of the API and client, headless Chromium in the Mexico City time zone, at `5cec68b` and on `client` (`7b79d4b`). See Verification for the numbers. Two Clerk test users were used and deleted afterwards (Clerk and the local database).

### 2026-12-17: architecture doc updated for the review follow-ups
- **Why:** the doc didn't describe the review follow-ups or the live feed check. **Asked by:** the user.
- **Changed:** the "Feed times and stale responses" bullets and this branch's line in `docs/architecture/current-architecture.md`.
- **Commits:** `c702f14` sports-feed-fixes: architecture - review follow-ups and live feed check

### 2026-12-17: latest `client` merged in (after #77)
- **Why:** bring the branch up to date with its base after `realtime-fixes` (#77) merged into `client`. **Asked by:** not recorded here (merged in another session).
- **Changed:** nothing in this branch's own behaviour.
- **Commits:** `5cec68b` Merge client into sports-feed-fixes (after #77)
- **Tests:** client 93 → 132 (tests that came with `client`).
- **Checked:** `tsc --noEmit` and `vitest` in `apps/client` at `5cec68b`.

### 2026-12-17: review follow-ups for feed times, event odds and rewards
- **Why:** a code review of PR #81 found four problems. **Asked by:** the user (review, then "apply the fixes on the PR #81 branch").
- **Changed:**
  - `parseFeedTime` threw on a missing or non-string time (`value.trim()`), which emptied the top-events list or turned the event page into a 404. Now it gives an Invalid Date.
  - A time ending in a zone name (`... UTC`) got a `Z` appended and became Invalid Date. Now it is kept.
  - `useEventOdds` stayed loading when `eventId` became null during a request. Now it clears `loading` and `error`.
  - `useRewards` showed the previous user's data after an account change. Now it resets.
- **Commits:** `466b17e` Client fixes: review follow-ups for feed times, event odds and rewards
- **Files:** `apps/client/src/lib/feed-time.ts`, `apps/client/src/lib/feed-time.test.ts` (2 new cases: named zones; missing or non-string values), `apps/client/src/hooks/useCaliente.ts`, `apps/client/src/hooks/useRewards.ts`
- **Tests:** client 91 → 93.
- **Checked:** the whole repo's install, Prisma generate, type-check, tests and build pass. One API test (`ops.test.ts`) failed only because `REDIS_URL` was set in the run's environment; it passes without it. Live feed through the client's code: 46 top events and 470 sport events, no invalid times.

### 2026-12-17: latest `client` merged in (after #76)
- **Why:** bring the branch up to date with its base after `onboarding-fixes` (#76) merged into `client`. **Asked by:** not recorded here (merged in another session).
- **Changed:** nothing in this branch's own behaviour.
- **Commits:** `8d195cf` Merge client into sports-feed-fixes (after #76)

### 2026-12-16: PR opened into `client`
- **Why:** review of the fixes before they reach `client`. **Asked by:** not recorded here (opened in another session).
- **Changed:** [PR #81](https://github.com/NivSolomon-Socal/LaNeta/pull/81) "Client fixes: kickoff times and stale sports requests" → `client`.

### 2026-12-16: latest `client` merged in
- **Why:** bring the branch up to date with its base, so it has `client`'s nested-button fix (WatchButton beside the selection button instead of inside it: hydration error on the event page) and the Google Translate guard. **Asked by:** the user ("update all of the branches that checked out from client").
- **Changed:** nothing in this branch's own behaviour. The architecture doc keeps this branch's **Last updated** line.
- **Commits:** `418a625` Merge branch 'client' into sports-feed-fixes
- **Tests:** client 51 passed.
- **Checked:** `tsc --noEmit` and tests after the merge.

### 2026-12-16: dashboard and event page read zone-less start times as UTC
- **Why:** gap 7 fixed only `caliente.ts`; `hotGameToEvent` and `toEventPageData` read the same feed field with `new Date()`. **Asked by:** the user.
- **Changed:** `startTime` of top events and `start_time` of the event page go through `parseFeedTime`. Times with a zone are unchanged.
- **Commits:** `3a5da03` sports-feed-fixes: read zone-less start times as UTC on the dashboard and event page (gap 7)
- **Files:** `apps/client/src/lib/sports-format.ts`, `apps/client/src/lib/sports-format.test.ts`
- **Tests:** client 49 → 51 (zone-less, `Z`, offset and unparseable times through `hotGameToEvent` and `toEventPageData`).
- **Checked:** `pnpm lint` and `pnpm test` in `apps/client`.

### 2026-12-16: comment-sort guard moved to `comments-fixes`
- **Why:** `782a34f` also changed `CommentSection.tsx`, which `comments-fixes` changes too, so the two branches would conflict. **Asked by:** the user.
- **Changed:** the `CommentSection.tsx` part of `782a34f` is reverted here; `latest-request.ts`, its test and the hook guards stay. `comments-fixes` applies the same guard (same `latest-request.ts` content, so merging both is clean).
- **Commits:** `ce1b806` sports-feed-fixes: move comment-sort guard to comments-fixes (gap 19)
- **Files:** `apps/client/src/components/organisms/comments/CommentSection.tsx`
- **Tests:** client 51 (unchanged).
- **Checked:** `git merge-tree --write-tree sports-feed-fixes comments-fixes` has no conflicts.

### 2026-12-16: first version (gaps 7, 18, 19)
- **Why:** see Why. **Asked by:** the user.
- **Changed:** zone-less times in `caliente.ts` read as UTC; outdated sport/odds responses ignored; loading shown on the first load only.
- **Commits:**
  - `6b4470f` sports-feed-fixes: read zone-less feed times as UTC (gap 7)
  - `ccfbf49` sports-feed-fixes: show loading state only on first load (gap 18)
  - `782a34f` sports-feed-fixes: ignore outdated sport/odds/comment-sort responses (gap 19)
- **Files:** `apps/client/src/lib/feed-time.ts`, `apps/client/src/lib/latest-request.ts` (new, with tests), `apps/client/src/services/caliente.ts`, `apps/client/src/hooks/useCaliente.ts`, `apps/client/src/hooks/useRewards.ts`
- **Tests:** new `feed-time.test.ts` (3 cases) and `latest-request.test.ts` (2 cases); client 49 after this entry (unknown before).
- **Checked:** `pnpm lint` and `pnpm test` in `apps/client`.

## Implementation

| Path | Role |
|---|---|
| `apps/client/src/lib/feed-time.ts` | `parseFeedTime` |
| `apps/client/src/lib/latest-request.ts` | `createLatestGuard` |
| `apps/client/src/lib/sports-format.ts` | `parseFeedTime` for top events and the event page's `start_time` |
| `apps/client/src/services/caliente.ts` | `parseFeedTime` for event start times |
| `apps/client/src/hooks/useCaliente.ts` | guards; first-load-only loading; `useEventOdds` clears loading without an event |
| `apps/client/src/hooks/useRewards.ts` | first-load-only loading; reset on an account change |

Commits (oldest first):
- `6b4470f` 2026-12-16 sports-feed-fixes: read zone-less feed times as UTC (gap 7)
- `ccfbf49` 2026-12-16 sports-feed-fixes: show loading state only on first load (gap 18)
- `782a34f` 2026-12-16 sports-feed-fixes: ignore outdated sport/odds/comment-sort responses (gap 19)
- `ce1b806` 2026-12-16 sports-feed-fixes: move comment-sort guard to comments-fixes (gap 19)
- `3a5da03` 2026-12-16 sports-feed-fixes: read zone-less start times as UTC on the dashboard and event page (gap 7)
- `1d9dcd5` 2026-12-16 sports-feed-fixes: architecture - feed times and stale responses in the client
- `57711f8` 2026-12-16 sports-feed-fixes: build log - first version
- `418a625` 2026-12-16 Merge branch 'client' into sports-feed-fixes (merge)
- `4d5c920` 2026-12-16 sports-feed-fixes: build log - client merged in
- `8d195cf` 2026-12-17 Merge client into sports-feed-fixes (after #76) (merge)
- `466b17e` 2026-12-17 Client fixes: review follow-ups for feed times, event odds and rewards
- `5cec68b` 2026-12-17 Merge client into sports-feed-fixes (after #77) (merge)
- `c702f14` 2026-12-17 sports-feed-fixes: architecture - review follow-ups and live feed check

## Verification

At `5cec68b` (2026-12-17): `tsc --noEmit` and 132 tests in `apps/client` pass. At `466b17e`: the whole repo's type-check, tests and build pass.

Browser check (2026-12-17), PR `5cec68b` against base `client` `7b79d4b`:

| Check | PR #81 | Base `client` |
|---|---|---|
| Kickoff times, dashboard | 36 correct, 0 six hours late | 29 correct, 7 late |
| Kickoff times, /futbol | 9 correct, 0 late | 0 correct, 9 late |
| Feed replayed without zones, dashboard | 7 correct, 0 late | 3 correct, 33 late |
| Event page | loads, time correct | loads, time correct |
| Sport tabs, basketball answer 6 s late | NFL games only | basketball replaced the NFL list |
| Live page, 70 s | 7 refreshes, no loader | loader flashed once |
| Rewards, return to tab (answers simulated) | no loader | loader again |
| Rewards, account switch (answers simulated) | loader, then the new account's points | same |

## Open issues & follow-ups

- PR #81 targets `client`; it reaches `main` with `client`'s PR #75.
- Recheck one sport-page kickoff time after 2027-03-28: if the zone-less times turn out to be London time, they will show 1 hour late in British summer time.
- `useEventOdds` isn't used by any page yet, so its fix is covered only by the type check.
- The account-switch case in `useRewards` can't be reached through sign-out (it leaves `/rewards`); the fix matters only if an account can change while `/rewards` stays open.
- Overlap with `comments-fixes`: both carry `latest-request.ts` and its test with identical content.
