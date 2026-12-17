# Watchlist UX: price movement, targets, limit and undo in "Mis Cuotas"

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `watchlist-ux` |
| **PR** | [#83](https://github.com/NivSolomon-Socal/LaNeta/pull/83) → `client` |
| **Dates** | started 2026-12-17 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `402360e` watchlist-ux: MIGRATION.md - PR #83 into client |
| **Tests** | api 516, core 710 (5 skipped), client 66, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-17) |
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

- Following markets other than the sport's main one: the alert job only checks that market. `markets-display-fixes` (gap 10) limits the button to it; following any market would need a market id on `WatchlistItem` and a migration.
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
- `getLatestPrices(items)` in `@laneta/core/watchlist`: one query for the newest `OddsSnapshot` per event and market type (`MARKET_TYPE_BY_SPORT`, `DEFAULT_MARKET_TYPE`), then each selection's `dec_prc` by name. No snapshot yet, a selection missing from it, or an unreadable price gives `currentOdds: null`. Snapshots are written every 30 minutes by the odds-watchlist job, so a price can be up to 30 minutes old; `snapshotAt` says how old.
- `finished` items carry no price.

### Client
- `WatchlistList` (`components/organisms`) is the one list for `/watchlist` and the profile's "Mis Cuotas" tab (they were two copies). It shows:
  - a summary: `n/limit en seguimiento` with a bar, and the alert rule ("se mueve 0.15 o más, o llega a tu objetivo: en la app si estás conectado, si no por email")
  - per event: name, kickoff, a countdown (accent colour within 3 hours, "Pronto ·" on wider screens), links
  - per selection: `initial → current` with the change in % (green up, red down, "Sin cambios"), "Actualizado hace X min" or "Sin movimiento aún", a target button that opens an inline editor (comma accepted, more than 1, empty clears; "Quitar"; Escape cancels; 16px input on phones so iOS doesn't zoom), and an unfollow button
  - "Finalizados (últimas 24 h) · n", collapsed
  - a skeleton until the first fetch has finished, so "0/10" and the empty state don't flash
- `lib/watchlist.ts`: pure helpers (grouping, movement, countdown, "hace", selection labels, error messages, target parsing, target status).
- `WatchlistContext`:
  - `addWatch`, `removeWatch` and the new `setTarget` change the list at once and roll back if the call fails, with a Spanish toast (for example "Llegaste al límite de 10 cuotas en seguimiento").
  - After unfollowing, the toast offers "Deshacer", which follows again with the same starting odds and target. After following, it offers "Poner objetivo" (→ `/watchlist`).
  - New fields: `loaded`, `limit`, `alertThreshold`.
  - A failed fetch keeps what's on screen.
- `services/watchlist.ts`: remove and target calls return the API error, `eventId` is URL-encoded, unreadable JSON doesn't throw.
- `WatchButton`: the same eye both ways (following: accent colour, glow, thicker stroke), `aria-pressed`, the selection name in the `aria-label`, no backdrop blur (it smeared the price behind it).
- Follow button on the event page and in `OddsCell`: shown on touch screens (`@media (hover: none)`), on keyboard focus and when followed (`has-[[aria-pressed=true]]`), still on hover elsewhere. On the event page it sits bottom right, beside the short "87% · 1.15" line, so it doesn't cover the selection name or price.

## Calls made by Claude

- The follow button stays hidden for signed-out visitors: every page with odds requires sign-in (`proxy.ts`), so showing it would reach no one. Dropped from the approved plan (2026-12-17).
- Prices come from the job's snapshots, not a live feed call (2026-12-17).
- The profile tab's layout was the base for the shared list (2026-12-17).
- "Soon" means kickoff within 3 hours; on phones only the colour marks it, so the event name isn't cut (2026-12-17).
- Event-page follow button moved from top right to bottom right (2026-12-17).
- Selection labels: Draw/Tie → Empate, Home → Local, Away → Visitante, Yes → Sí (2026-12-17).

## Changelog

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

## Verification

All workspaces type-check, test and build (2026-12-17): api 516, core 710, client 66, sports 269, worker 116, redis 40, db 2. Browser check of every flow on the local stack: 23/24, the one failure a test-script time window (see the Changelog).

## Open issues & follow-ups

- PR #83 targets `client`. Merging it is a branch merge and needs the user's approval. If it isn't merged before #75, then after #75 merges: merge `main` in (with approval), `/verify`, `/pr-check`, and retarget #83 to `main`.
- **Conflict with `markets-display-fixes`:** that branch also edits `event-markets-client.tsx` near the follow button. Whichever merges second needs a small conflict fix.
- **Selections of other markets:** until `markets-display-fixes` merges, a selection followed outside the main market shows "Sin movimiento aún" for good, since the job never snapshots it.
- **Deploy order:** the client works with an older API (it falls back to 10 and 0.15 and shows no movement), so either order is safe.
- Not caused by this branch, seen during the check: `GET /api/rewards/progress` answers 500 for the test user, and the dashboard's follow button still covers part of the % on match cards.
