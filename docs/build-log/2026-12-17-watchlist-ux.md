# Watchlist UX: price movement, targets, limit and undo in "Mis Cuotas"

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `watchlist-ux` |
| **PR** | [#83](https://github.com/NivSolomon-Socal/LaNeta/pull/83) → `client` |
| **Dates** | started 2026-12-17 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `ac98855` watchlist-ux: architecture - snapshots after following, UTC feed times, main-market follow, Caliente price |
| **Tests** | api 516, core 712 (5 skipped), client 84, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-17) |
| **Depends on** | `client` (#75): `apps/client` exists only there |
| **Stacked on** | `client` (#75) |

## Why

The watchlist page showed only the odds at the moment a selection was followed. The whole point of following is the movement, and it wasn't shown anywhere. Target odds were supported by the API (`PATCH /api/watchlist/:eventId/:selectionName`) but no screen could set them. Users weren't told when alerts are sent, hit the 10-item limit without warning, never saw finished events on `/watchlist` (only in the profile tab), and lost a selection for good on a mis-tap. The follow button was a crossed-out eye (read as "hidden") and invisible on touch screens on the event page (UX audit B9).

## Goals

1. Each upcoming selection shows its starting odds, its current odds and the change, with when the price was read.
2. Users can set, change and clear target odds from the watchlist.
3. The page says how many selections are followed out of the limit, and when an alert is sent.
4. Events that finished in the last 24 hours are listed on `/watchlist` too.
5. Following, unfollowing and targets update the screen at once, roll back on failure with a Spanish error, and unfollowing can be undone.
6. The follow button can be seen and used on touch screens and with a keyboard.

## Non-goals

- Following markets other than the sport's main one: the alert job only checks that market, so the event page shows the button only there (the rule of `markets-display-fixes`, gap 10). Following any market would need a market id on `WatchlistItem` and a migration.
- A notice when odds alerts are switched off: it needs `oddsAlerts` on `/me`, which is on `odds-alerts-fixes`.
- Translating every market name (audit B11): only the selection names the watchlist shows.
- The follow button covering the percentage on dashboard match cards (`EventCard`): unchanged.

## Anti-goals

- No feed call per watchlist load: prices come from the snapshots the job already stores.
- No change to existing response fields: older clients must keep working.
- A failed write never leaves the screen showing something the server didn't save.

## Design

### API: `GET /api/watchlist`
- Each item in `items` gains `currentOdds` (number or null) and `snapshotAt` (ISO time or null).
- The body gains `limit` (`MAX_WATCHLIST_ITEMS`, 10) and `alertThreshold` (`ODDS_CHANGE_THRESHOLD`, 0.15), so the client reads them instead of copying them.
- `getLatestPrices(items)` in `@laneta/core/watchlist`: one query for the newest `OddsSnapshot` per event and market type (`MARKET_TYPE_BY_SPORT`, `DEFAULT_MARKET_TYPE`), then each selection's `dec_prc` by name. A snapshot taken before the item was created isn't used (it would show a move from before following). No usable snapshot, a selection missing from it, or an unreadable price gives `currentOdds: null`. Snapshots are written every 30 minutes by the odds-watchlist job, so a price can be up to 30 minutes old; `snapshotAt` says how old.
- `finished` items carry no price.

### API: `POST /api/watchlist`
- A `startTime` with no zone ("2026-12-20T02:00:00", the odds feed's UTC) is read as UTC, not in the server's time zone (`parseZonelessAsUtc`). A zone given is kept.

### Client
- `WatchlistList` (`components/organisms`) is the one list for `/watchlist` and the profile's "Mis Cuotas" tab (they were two copies). It shows:
  - a summary: `n/limit en seguimiento` with a bar, and the alert rule ("se mueve 0.15 o más, o llega a tu objetivo: en la app si estás conectado, si no por email")
  - per event: name, kickoff, a countdown (accent colour within 3 hours, "Pronto ·" on wider screens), links
  - per selection: `initial → current` with the change in % (green up, red down, "Sin cambios"), "Actualizado hace X min" or "Sin movimiento aún", a target button that opens an inline editor (comma accepted, more than 1, empty clears; "Quitar"; Escape cancels; 16px input on phones so iOS doesn't zoom), and an unfollow button
  - "Finalizados (últimas 24 h) · n", collapsed
  - a skeleton until the first fetch has finished, so "0/10" and the empty state don't flash
- `lib/watchlist.ts`: pure helpers (grouping, movement, countdown, "hace", selection labels, error messages, target parsing, target status, the passed-target notice).
- Target editor: a target the price has already reached or passed is saved only on a second tap, after a notice that the alert comes only if the price moves back to it (the job alerts on a crossing between two checks).
- `WatchlistContext`:
  - `addWatch`, `removeWatch` and the new `setTarget` change the list at once and roll back if the call fails, with a Spanish toast (for example "Llegaste al límite de 10 cuotas en seguimiento").
  - After unfollowing, the toast offers "Deshacer", which follows again with the same starting odds and target. After following, it offers "Poner objetivo" (→ `/watchlist`).
  - New fields: `loaded`, `limit`, `alertThreshold`.
  - A failed fetch keeps what's on screen. A fetch that started before a local change doesn't overwrite the list.
  - Adding past the limit shows the error without a request or a flashing row.
  - Fetches once per signed-in user (keyed on `clerkId`); refetches 1.5 s after the last `odds_movement` socket notification of a burst. `/watchlist` fetches again only on a return visit.
- `services/watchlist.ts`: remove and target calls return the API error, `eventId` is URL-encoded, unreadable JSON doesn't throw.
- `WatchButton`: the same eye both ways (following: accent colour, glow, thicker stroke), `aria-pressed`, the selection name in the `aria-label`, no backdrop blur (it smeared the price behind it). Disabled until the list has loaded, so a followed selection can't be followed again (which would reset its starting odds).
- Dashboard card (`EventCard`): following saves Caliente's price whatever bookmaker the card shows (the others are generated); no button for a sport without a feed code.
- Feed times: `lib/feed-time.ts` and `lib/sports-format.ts` read zone-less feed times as UTC (copied unchanged from `sports-feed-fixes`), so the dashboard and the event page save the same kickoff.
- Follow button on the event page: only on the main market (`lib/event-markets.ts` `findMainMarket`, copied unchanged from `markets-display-fixes`); shown on touch screens (`@media (hover: none)`), on keyboard focus and when followed (`has-[[aria-pressed=true]]`), still on hover elsewhere. On the event page it sits bottom right, beside the short "87% · 1.15" line, so it doesn't cover the selection name or price.

## Calls made by Claude

- The follow button stays hidden for signed-out visitors: every page with odds requires sign-in (`proxy.ts`), so showing it would reach no one. Dropped from the approved plan (2026-12-17).
- Prices come from the job's snapshots, not a live feed call (2026-12-17).
- The profile tab's layout was the base for the shared list (2026-12-17).
- "Soon" means kickoff within 3 hours; on phones only the colour marks it, so the event name isn't cut (2026-12-17).
- Event-page follow button moved from top right to bottom right (2026-12-17).
- Selection labels: Draw/Tie → Empate, Home → Local, Away → Visitante, Yes → Sí (2026-12-17).
- The fixes owned by #81 (feed times) and #80 (main market) were copied as identical files rather than written again, so the merges stay clean (2026-12-17).
- A passed target is warned about and saved on a second tap, not refused (2026-12-17).

## Changelog

### 2026-12-17: fixes from a scan of the client watchlist
- **Why:** the user asked for a scan for potential issues, then asked to fix all 12 found. **Asked by:** the user.
- **Changed:**
  1. Dashboard card: following with Winner.mx or another bookmaker selected saved that bookmaker's generated price; now Caliente's.
  2. Movement was computed against snapshots taken before following; those are ignored now.
  3. The kickoff saved depended on where the user followed (dashboard read zone-less feed times as local; the API read them in its own time zone); both read them as UTC now.
  4. Follow buttons were enabled before the list loaded; a tap re-followed and reset the starting odds.
  5. A fetch in flight could undo a local add or remove.
  6. Odds alerts didn't refresh the list.
  7. The event page offered following on every market, where a shared selection name matched across markets; now only the main market.
  8. At the limit, a row appeared and vanished; now an error and no request.
  9. A target already passed showed ✓ with no explanation; now a notice and a confirming tap.
  10. The dashboard's `'FOOT'` fallback for unknown sports: never reached in practice (every sport type is mapped, unknown sports are dropped earlier); replaced by no button.
  11. Two fetches per page load: the page's own fetch is gone; the remaining duplicate is React Strict Mode in development (production build measured: 1).
  12. `OddsCell`'s follow wrapper had no caller; removed.
- **Commits:**
  - `816d8c2` watchlist-ux: current price only from snapshots taken after following; zone-less startTime read as UTC
  - `611191a` watchlist-ux: follow saves the feed's UTC kickoff and only the main market can be followed (as in #81 and #80)
  - `1c27437` watchlist-ux: follow at Caliente's price, limit check, one fetch per user, live refresh, passed-target notice
  - `ac98855` watchlist-ux: architecture - snapshots after following, UTC feed times, main-market follow, Caliente price
- **Files:** `packages/core/src/watchlist/service.ts`, `packages/core/src/watchlist/validation.ts`, `apps/client/src/components/organisms/EventCard.tsx`, `apps/client/src/contexts/WatchlistContext.tsx`, `apps/client/src/components/atoms/WatchButton.tsx`, `apps/client/src/components/organisms/WatchlistList.tsx`, `apps/client/src/app/event/[eventId]/event-markets-client.tsx`, `apps/client/src/app/watchlist/page.tsx`, `apps/client/src/components/atoms/OddsCell.tsx`, `apps/client/src/lib/{watchlist,feed-time,event-markets,sports-format}.ts`.
- **Tests:** core 710 → 712 (snapshot older than the item; zone-less `startTime` as UTC, run under `TZ=Asia/Jerusalem`); api 516 (the GET test now follows before its snapshot); client 66 → 84 (`passedTargetNotice`, plus the tests of the copied `feed-time`, `event-markets` and `sports-format` changes).
- **Checked:** type-check, all tests and build pass. Browser check against the dev servers already running on 3000/4000 from this worktree, as the `laneta-postman` test user, 10 checks: #2 (both cases), #9 (notice, not saved, saved after confirming), #8 (toast, no POST), #1 (Codere showed 8.5, Caliente 8.9, saved 8.9), #7 (3 buttons on the event page), #3 (dashboard and event page both saved `2026-12-18T19:45:00Z`). #11 failed in development (2 fetches) and was traced to React Strict Mode; a production build on port 3002 fetched once per load. #6 (socket refresh) wasn't checked in the browser: no worker was running. Test rows deleted and the session signed out afterwards.
- **Merge check** (`git merge-tree`, nothing merged): with `sports-feed-fixes` no code conflict; with `markets-display-fixes` only `event-markets-client.tsx` (the follow-button wrapper); both also conflict in the build-log index.

### 2026-12-17: PR opened into `client`
- **Why:** the user chose the same route as the other client fixes (#76–#82). **Asked by:** the user.
- **Changed:** PR #83 `watchlist-ux` → `client`, titled "Client fixes: watchlist price movement, targets and undo". Merging it adds this work to #75, which then carries it into `main`.
- **Commits:** `402360e` watchlist-ux: MIGRATION.md - PR #83 into client

### 2026-12-17: first version
- **Why:** the user asked how to improve the watchlist's UX, then approved a plan for this branch. **Asked by:** the user.
- **Changed:** everything in Design. Before: the page showed the starting odds and a delete button only; targets couldn't be set; no limit, alert rule or finished events on `/watchlist`; deletes had no undo and failures were silent; the follow button was invisible on touch screens on the event page.
- **Commits:**
  - `f8b0ec1` watchlist-ux: GET /api/watchlist returns each item's current price, the limit and the alert threshold
  - `1326053` watchlist-ux: watchlist shows price movement, targets, limit and finished events; follow and unfollow update instantly with undo
  - `992e5f8` watchlist-ux: architecture - watchlist prices, limit and threshold in GET /api/watchlist; client watchlist list
  - `9b75d7a` watchlist-ux: MIGRATION.md - Watchlist UX row (branch, stacked on client #75)
- **Files:** `packages/core/src/watchlist/service.ts` (`getLatestPrices`), `apps/api/app/api/watchlist/route.ts`, `apps/client/src/components/organisms/WatchlistList.tsx` (new), `apps/client/src/lib/watchlist.ts` (new), `apps/client/src/contexts/WatchlistContext.tsx`, `apps/client/src/services/watchlist.ts`, `apps/client/src/components/atoms/WatchButton.tsx`, `apps/client/src/components/atoms/OddsCell.tsx`, `apps/client/src/app/event/[eventId]/event-markets-client.tsx`, `apps/client/src/app/watchlist/page.tsx`, `apps/client/src/app/profile/page.tsx` (its own copy of the list removed).
- **Tests:** core 706 → 710 (`getLatestPrices`: newest snapshot of the main market, the sport's market type, null cases, empty list); api 515 → 516 (`GET` prices, `limit` and `alertThreshold` in the empty response); client 44 → 66 (`lib/watchlist.test.ts`).
- **Checked:** type-check, all tests and build pass. Browser check on the local stack (headless Chromium, iPhone 13 size, signed in as the `laneta-postman` test user), 24 checks:
  - movement, "actualizado hace", "Sin movimiento aún", counter, alert rule, countdown
  - target: refuses "abc", saves "2,5" as 2.50, clears 3.80
  - unfollow, then Deshacer restores the row with its starting odds
  - a failed DELETE (mocked 500) puts the row back with an error toast
  - finished section
  - profile tab after a fresh load
  - follow from a dashboard card: "Poner objetivo" toast, `aria-pressed`, row saved, unfollow removes it
  - event page on a touch screen: follow button opacity 1

  23 passed. The failure was the script's own 10–19 min window for "Actualizado hace 21 min". The browser check found three problems, fixed before the commit:
  - the empty state flashed before the first fetch
  - the "Pronto" badge cut the event name on phones
  - the follow button covered the selection name and price on the event page

  Test rows were deleted afterwards and the session was signed out.

## Implementation

| Path | Role |
|---|---|
| `packages/core/src/watchlist/service.ts` | `getLatestPrices`, `latestPriceKey` |
| `apps/api/app/api/watchlist/route.ts` | `GET` adds prices, `limit`, `alertThreshold` |
| `apps/client/src/lib/watchlist.ts` | Pure helpers for the list |
| `apps/client/src/components/organisms/WatchlistList.tsx` | The shared list: summary, events, selections, target editor, finished |
| `apps/client/src/contexts/WatchlistContext.tsx` | State, optimistic writes, undo, `setTarget`, `loaded` |
| `apps/client/src/services/watchlist.ts` | HTTP calls, errors passed back |
| `apps/client/src/components/atoms/WatchButton.tsx` | Follow button |

- Tailwind 3.4 arbitrary variants `[@media(hover:none)]:` and `has-[…]:` (checked in the built CSS).
- All commits, oldest first:
  - `f8b0ec1` 2026-12-17 watchlist-ux: GET /api/watchlist returns each item's current price, the limit and the alert threshold
  - `1326053` 2026-12-17 watchlist-ux: watchlist shows price movement, targets, limit and finished events; follow and unfollow update instantly with undo
  - `992e5f8` 2026-12-17 watchlist-ux: architecture - watchlist prices, limit and threshold in GET /api/watchlist; client watchlist list
  - `9b75d7a` 2026-12-17 watchlist-ux: MIGRATION.md - Watchlist UX row (branch, stacked on client #75)
  - `402360e` 2026-12-17 watchlist-ux: MIGRATION.md - PR #83 into client
  - `816d8c2` 2026-12-17 watchlist-ux: current price only from snapshots taken after following; zone-less startTime read as UTC
  - `611191a` 2026-12-17 watchlist-ux: follow saves the feed's UTC kickoff and only the main market can be followed (as in #81 and #80)
  - `1c27437` 2026-12-17 watchlist-ux: follow at Caliente's price, limit check, one fetch per user, live refresh, passed-target notice
  - `ac98855` 2026-12-17 watchlist-ux: architecture - snapshots after following, UTC feed times, main-market follow, Caliente price

## Verification

All workspaces type-check, test and build (2026-12-17): api 516, core 712, client 84, sports 269, worker 116, redis 40, db 2. Browser checks: the first version 23/24 (one test-script time window), the scan fixes 9/10 in development, plus one fetch per load in a production build (see the Changelog). The socket refresh is untested in the browser.

## Open issues & follow-ups

- PR #83 targets `client`. Merging it is a branch merge and needs the user's approval. If it isn't merged before #75, then after #75 merges: merge `main` in (with approval), `/verify`, `/pr-check`, and retarget #83 to `main`.
- **Conflict with `markets-display-fixes` (#80):** `event-markets-client.tsx`, the follow-button wrapper (this branch moved it bottom right and adds touch visibility). Keep this branch's wrapper inside #80's main-market condition. The copied lib files merge cleanly with #80 and #81.
- **Undo after following:** an undone unfollow is a new row, so its movement shows only from the next snapshot (up to 30 minutes).
- **Socket refresh** (`odds_movement` → refetch) has no browser check yet.
- **Deploy order:** the client works with an older API (it falls back to 10 and 0.15 and shows no movement), so either order is safe.
- Not caused by this branch, seen during the check: `GET /api/rewards/progress` answers 500 for the test user, and the dashboard's follow button still covers part of the % on match cards.
