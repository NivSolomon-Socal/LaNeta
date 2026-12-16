# Sports feed fixes: zone-less times read as UTC, stale responses ignored

| | |
|---|---|
| **Status** | 🔵 branch only |
| **Branch** | `sports-feed-fixes` |
| **PR** | none (no PR until `client` merges) |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-16 |
| **Last logged commit** | `418a625` Merge branch 'client' into sports-feed-fixes |
| **Tests** | client 51 (2026-12-16); api, core, sports, worker not re-run (only `apps/client` changed) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

The odds feed's event times can come without a zone ("2026-12-16 02:00:00", UTC). `new Date()` reads those as the browser's local time, so kick-off times were shifted by the viewer's offset (gap 7). The sport, top-events and odds hooks also let a slow older response overwrite a newer one, and a refresh showed the loading skeleton again (gaps 18, 19).

## What we verified (2026-12-16)

- The `start_time` of the dashboard's top events (`NeutralGame`) and of the event page (`NeutralEventMarkets`) is the feed's `start_time` passed through unchanged: `toNeutralEvent` / `toNeutralHotGame` / `eventMarkets` in `packages/sports/src/odds-feed/` copy `event.start_time`, `game.event_start_time` and `ev.start_time`. The neutral-format check (`packages/sports/src/neutral.ts`) only requires a string. The sports-service provider returns its vendor's bodies unchanged.
- That is the same raw field `apps/client/src/services/caliente.ts` already read, so it has the same zone as the case gap 7 fixed. No code or type in the repo, or in the old repos, says the feed always sends a zone; the fixtures and tests all use `Z`, which is why a zone can't be assumed either.
- `parseFeedTime` leaves any time that has a `Z` or an offset unchanged, so using it everywhere is safe whichever form the feed sends.

## Goals

1. A zone-less feed time is shown as the same instant in every browser time zone, on the sport pages, the dashboard and the event page.
2. An outdated sport, top-events or odds answer never replaces a newer one, nor clears its loading state.
3. A background refresh of the dashboard odds or the rewards page doesn't bring back the loading skeleton.

## Non-goals

- The comment-sort race: it moved to `comments-fixes` (same gap 19), which owns `CommentSection.tsx`.
- `apps/client/src/app/event/[eventId]/event-markets-client.tsx`: not edited (another branch changes it). `toEventPageData` already gives it an ISO string.

## Anti-goals

- A time with an explicit zone must never be moved.
- An unparseable time must never throw: it is kept as it was.

## Design

### Feed times (`src/lib/feed-time.ts`)

`parseFeedTime(value)`: a time without a zone is UTC; a bare date is UTC midnight; `Z` and offsets (`-06:00`, `-0600`) are kept. Used by:
- `services/caliente.ts`: `startTime` of both event transforms.
- `lib/sports-format.ts` `hotGameToEvent`: `startTime` of top events.
- `lib/sports-format.ts` `toEventPageData`: `event.start_time` becomes a UTC ISO string (a value that doesn't parse stays as it was), so the event page's `new Date(event.start_time)` and the `startTime` / `eventDate` props it passes on are right.

### Stale responses (`src/lib/latest-request.ts`)

`createLatestGuard()`: `start()` returns `isCurrent()`; `cancel()` outdates every pending request. `useCalienteEvents`, `useTopEvents` and `useEventOdds` start a request, drop its result and error if it isn't current, set `loading` false only if it is, and cancel on unmount.

### Loading state

`useAllSportsEventsWithOdds` and `useRewards` set `loading` only before the first load.

## Calls made by Claude

- `toEventPageData` normalises `start_time` itself instead of editing `event-markets-client.tsx`, because `markets-display-fixes` edits that file (2026-12-16).
- Applied `parseFeedTime` to the dashboard and event page although the feed's zone isn't proven, because it can't change a time that has a zone (2026-12-16).

## Changelog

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
| `apps/client/src/hooks/useCaliente.ts` | guards; first-load-only loading |
| `apps/client/src/hooks/useRewards.ts` | first-load-only loading |

Commits (oldest first):
- `6b4470f` 2026-12-16 sports-feed-fixes: read zone-less feed times as UTC (gap 7)
- `ccfbf49` 2026-12-16 sports-feed-fixes: show loading state only on first load (gap 18)
- `782a34f` 2026-12-16 sports-feed-fixes: ignore outdated sport/odds/comment-sort responses (gap 19)
- `ce1b806` 2026-12-16 sports-feed-fixes: move comment-sort guard to comments-fixes (gap 19)
- `3a5da03` 2026-12-16 sports-feed-fixes: read zone-less start times as UTC on the dashboard and event page (gap 7)
- `1d9dcd5` 2026-12-16 sports-feed-fixes: architecture - feed times and stale responses in the client
- `418a625` 2026-12-16 Merge branch 'client' into sports-feed-fixes

## Verification

`pnpm lint` (tsc) and `pnpm test` in `apps/client` pass: 51 tests (2026-12-16). Not run in a browser.

## Open issues & follow-ups

- No PR until `client` merges into `main`. Then merge `main` in (with approval), `/verify`, `/pr-check`, and ask before opening the PR.
- Whether the feed really sends zone-less times is not proven by anything in the repo (see What we verified); confirm with a live feed response.
- Overlap with `comments-fixes`: both carry `latest-request.ts` and its test with identical content.
