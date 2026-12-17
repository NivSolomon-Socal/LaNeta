# Markets display fixes: event page not-found/retry, handicap lines, hero group, follow on the main market

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `markets-display-fixes` |
| **PR** | #80 → `client` |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `da62ee8` markets-display-fixes: architecture - hero on the main market, main market needs selections, noindex error page |
| **Tests** | 2026-12-17 (second review): client 107, sports 270, core 712 (5 skipped), api 531, worker 116 (32 skipped), redis 40, db 2; earlier: client 99 (2026-12-17, after `client` merged in); 2026-12-16: client 58, core 706 (5 skipped), api 515, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-16) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

The event page (`/event/[eventId]`) of the migrated client showed wrong or missing things compared with laneta-client-main: any fetch failure looked like "event not found", markets with a handicap or total line (e.g. "Total de goles" +2.5) were indistinguishable, the hero market's other group members were dropped, and the odds-follow button appeared on whatever market came first, while the server's odds alerts only watch the sport's main market (first market of the sport's main `mkt_sort`, else the first). Gaps 10, 12, 13 and 16 of the client gap list.

## Goals

1. The not-found page shows only for a 404 or a 400 (malformed event id); any other failure shows a retry message (gap 16).
2. The follow button shows only on the market the server's odds watchlist compares (gap 10), by one rule shared with the server.
3. The hero market's group siblings are listed; only the hero market itself is skipped (gap 13).
4. A market's handicap/total line is shown in the hero, the list and the bet panel (gap 12).

## Non-goals

- No change to the odds watchlist's rule (packages/core). The only `packages/*` change is the sports service's main mark, aligned with that rule (2026-12-17).

## Anti-goals

- A selection of a non-main market must never be followable (the server would match its name against the main market's selections and alert on the wrong price).
- While searching (a filtered list) a non-main market must not become "main" just because it is first.

## Design

### Event page (`apps/client/src/app/event/[eventId]`)
- `page.tsx` + `src/lib/event-markets-fetch.ts` (`loadEventMarkets`): a 404 from the markets route, or a 400 (the API rejects a malformed event id, so a retry can't help), renders the not-found page; any other failure renders a retry message.
- `event-markets-client.tsx`: the hero is `heroMarketOf(markets)`: the main market, else `markets[0]`, so the hero and the follow buttons agree; `listGroups(marketGroups, heroMarketId)` drops only that market from the list, not its group (nothing while searching).
- `marketLabel(market)` (`src/lib/event-markets.ts`) appends the handicap/total line unless the name already has a number of the same value ("+4.5" = "4.5" = "4.50"; "12.5", "-4.5" and ordinals like "1ª" don't count); used in the hero, the list, and the bet panel. No regex lookbehind: iOS Safari before 16.4 can't parse one.
- The error page's metadata is robots noindex (the page answers 200); `generateMetadata` fetches with the page's `search`, so Next dedupes the fetch and both see the same answer.

### One main-market rule (`src/lib/event-markets.ts`)
Server rule: core `extractSelections` takes the first market with selections whose `mkt_sort` is the sport's type (`MARKET_TYPE_BY_SPORT` in `packages/core/src/odds-watchlist/check.ts`, same table as `mainMarketType` in `packages/sports`), else the first market with selections; the sports service marks the same market `type: "match_result"`.
- The client uses that mark instead of re-deriving the rule: `toEventPageData` keeps `type: "match_result"` as `isMain` on the market, and `findMainMarket(markets)` returns the market with `isMain` and selections. Both the mark and the odds watchlist take the first main-type market in the **feed's** order; the event page sorts markets by display order, so re-deriving the rule on the sorted list (the first version, with a copy of the table) could pick a different market when an event has two of the main type.
- No fallback: an event without a main market has no follow button (the watchlist only compares that market). The mark is set before a search filters the list (`filterMarkets` in packages/sports), so a search keeps it.
- The follow button shows where `market.mkt_id === followMarketId`. If the main market is not the hero, it shows in the list with its follow button.
- `mainMarket` in `sports-format.ts` (dashboard cards) uses the same neutral `type`.

## Changelog

### 2026-12-17: `client` merged in (build-log index conflict)
- **Why:** `client` moved on (#76, #77 and #87 merged into it) and PR #80 conflicted with it in the build-log index. **Asked by:** the user, who approved merging `client` into this branch.
- **Changed:** nothing in the code. The only conflict was `docs/build-log/README.md`, where both sides added rows; all rows are kept and this step's row was renumbered after `client`'s.
- **Commits:** `18bef70` Merge client into this branch.
- **Checked:** `tsc --noEmit` and `vitest run` in `apps/client` after the merge.

### 2026-12-17: second review of #80 (hero = main market, main mark needs selections, line labels, noindex)
- **Why:** a second review of #80 found: the sports service marked the first main-type market even without selections while the odds watchlist skips to the next with selections (no follow button then); the hero (`markets[0]`, labelled "Mercado Principal") could differ from the followable market; `marketLabel`'s substring check dropped lines ("Total 12.5" has "2.5") or doubled them ("Handicap 4.5" + "+4.5"); the retry page answered 200 and was indexable. The `/code-review` of the fix found ordinals ("1ª") and "2.50" vs "2.5" still mislabelled, and that `generateMetadata` fetched without `search`, so its noindex could disagree with the page. **Asked by:** the user ("yes fix them. test and check your changes. then make code-review").
- **Changed:** `toNeutralMarkets` (packages/sports): main mark only on a main-type market with selections. Hero: `markets[0]` → `heroMarketOf(markets)` (main market, else first). `marketLabel`: substring → same value among the numbers in the name. Error metadata: robots noindex; `generateMetadata` takes `searchParams`.
- **Commits:**
  - `4de5e18` markets-display-fixes: hero and follow button on the same main market, main market needs selections, line labels by value, noindex on the error page
  - `da62ee8` markets-display-fixes: architecture - hero on the main market, main market needs selections, noindex error page
- **Files:** `packages/sports/src/odds-feed/neutral.ts`, `.../provider.test.ts`, `apps/client/src/lib/event-markets.ts`, `.../event-markets.test.ts`, `src/app/event/[eventId]/event-markets-client.tsx`, `src/app/event/[eventId]/page.tsx`, `docs/architecture/current-architecture.md`
- **Tests:** sports 269 → 270 (empty main-type market skipped; fails on the old rule); client 99 → 107 (`heroMarketOf`; `marketLabel`: whole numbers, sign, value, ordinals, non-numeric line).
- **Checked:** `pnpm lint`, `pnpm test` (all workspaces, before the review fixes), client and sports `tsc --noEmit`, client tests after the review fixes. Confirmed Next 16 caches only 200 fetches, so a failed fetch isn't served from cache on retry. No browser check.

### 2026-12-17: review of #80 (follow button on the sports service's main mark, 400 is not found)
- **Why:** review of #80 found that the copied table picked the first main-type market in **display** order while the odds watchlist and the sports service's `match_result` mark take the first in **feed** order, so with two main-type markets the button could sit on a market alerts don't compare (silently: the selection names match); and that a malformed event id (API 400) showed "temporary error, retry", which can't help. The status table still said no PR. **Asked by:** the user ("fix them all on markets-display-fixes").
- **Changed:** Follow button: `findMainMarket(markets, sportCode, { fallback })` on a copied table → the market `toEventPageData` marks `isMain` (from the sports service's `type: "match_result"`), no fallback. `MAIN_MARKET_TYPE_BY_SPORT` and `mainMarketType` removed from the client. `loadEventMarkets`: 400 → `not_found`. PR #80 recorded.
- **Commits:**
  - `bf74a4f` markets-display-fixes: follow button uses the sports service's main-market mark; 400 is not found (gap 10, gap 16)
  - `f03b52c` markets-display-fixes: architecture - follow button uses isMain, 400 is not found
- **Files:** `apps/client/src/lib/sports-format.ts`, `.../sports-format.test.ts`, `src/lib/event-markets.ts`, `.../event-markets.test.ts`, `src/lib/event-markets-fetch.ts`, `.../event-markets-fetch.test.ts`, `src/app/event/[eventId]/event-markets-client.tsx`, `docs/architecture/current-architecture.md`
- **Tests:** client 98 → 99 (table lock, preference and fallback tests replaced by: mark wherever it is, no fallback, main without selections ignored; `isMain` kept on exactly the tagged market of the real football and basketball responses; 400 is not_found).
- **Checked:** `pnpm lint` (tsc) and `pnpm test` in `apps/client`. Other workspaces untouched, not re-run. No browser check.

### 2026-12-16: latest `client` merged in
- **Why:** bring the branch up to date with its base, so it has `client`'s nested-button fix (WatchButton beside the selection button instead of inside it: hydration error on the event page) and the Google Translate guard. **Asked by:** the user ("update all of the branches that checked out from client").
- **Changed:** nothing in this branch's own behaviour. One conflict in `event-markets-client.tsx`: resolved by keeping both sides, `client`'s wrapper div with WatchButton as a sibling of the selection button, plus this branch's `handleSelectionClick(market, selection)` and main-market-only follow button (`market.mkt_id === followMarketId`). The architecture doc keeps this branch's **Last updated** line and notes the merge.
- **Commits:** `d9e884a` Merge branch 'client' into markets-display-fixes; `bb761ec` markets-display-fixes: architecture - client merged in, nothing architectural
- **Tests:** client 58 passed.
- **Checked:** `tsc --noEmit` and tests after the merge.

### 2026-12-16: follow button follows the server's main-market rule
- **Why:** The follow button showed on `markets[0]`, which is not always the market odds alerts watch. **Asked by:** the user (gap 10 follow-up: one shared definition).
- **Changed:** Follow button: `markets[0]` → `findMainMarket` (sport's main `mkt_sort`, else first with selections; no fallback while searching). Hero unchanged. Table copied into the client and locked by a test.
- **Commits:**
  - ``fb8d64d`
- **Files:** `apps/client/src/lib/event-markets.ts`, `.../event-markets-client.tsx`
- **Tests:** client 58 after (new tests: table lock, preference order, fallback, no-fallback)
- **Checked:** `pnpm lint`; `pnpm test` all green (worker `odds-email-gate` and api `user/me` rate-limit tests are flaky under load; they passed on re-run)

### 2026-12-16: gaps 16, 10, 13, 12
- **Why:** Display differences found comparing the migrated event page with laneta-client-main. **Asked by:** the user (gap list).
- **Changed:** Not-found only for a 404 (retry message otherwise); follow button only on the first market; hero group siblings listed; handicap/total line shown.
- **Commits:**
  - ``9ad928e` markets-display-fixes: show not-found only for a 404, retry message otherwise (gap 16)
  - `f3da123` markets-display-fixes: show odds-follow button only on the main market (gap 10)
  - `2103d27` markets-display-fixes: list the other markets of the hero market's group (gap 13)
  - `a31dc28` markets-display-fixes: show handicap/total line for single markets, hero and bet panel (gap 12)
- **Files:** `apps/client/src/app/event/[eventId]/*`, `src/lib/event-markets.ts`, `src/lib/event-markets-fetch.ts`
- **Tests:** event-markets and event-markets-fetch tests added
- **Checked:** `pnpm lint`, `pnpm test`

## Implementation

| Path | Role |
|---|---|
| `apps/client/src/app/event/[eventId]/page.tsx` | Server page: loads markets, not-found vs retry |
| `apps/client/src/app/event/[eventId]/event-markets-client.tsx` | Hero, grouped list, follow button, bet panel |
| `apps/client/src/lib/event-markets-fetch.ts` | `loadEventMarkets`: 404/400 vs other failures |
| `apps/client/src/lib/event-markets.ts` | `marketLabel`, `listGroups`, `findMainMarket` (by `isMain`), `heroMarketOf` |
| `packages/sports/src/odds-feed/neutral.ts` | `toNeutralMarkets`: main mark on the first main-type market with selections |
| `apps/client/src/lib/sports-format.ts` | `toEventPageData` keeps the main-market mark as `isMain` |

Commits, oldest first (`git log --no-merges client..HEAD`):

- `9ad928e` 2026-12-16 markets-display-fixes: show not-found only for a 404, retry message otherwise (gap 16)
- `f3da123` 2026-12-16 markets-display-fixes: show odds-follow button only on the main market (gap 10)
- `2103d27` 2026-12-16 markets-display-fixes: list the other markets of the hero market's group (gap 13)
- `a31dc28` 2026-12-16 markets-display-fixes: show handicap/total line for single markets, hero and bet panel (gap 12)
- `fb8d64d` 2026-12-16 markets-display-fixes: follow button follows the server's main-market rule, shared table locked by tests (gap 10)
- `d9e884a` 2026-12-16 Merge branch 'client' into markets-display-fixes
- `bb761ec` 2026-12-16 markets-display-fixes: architecture - client merged in, nothing architectural
- `bf74a4f` 2026-12-17 markets-display-fixes: follow button uses the sports service's main-market mark; 400 is not found (gap 10, gap 16)
- `f03b52c` 2026-12-17 markets-display-fixes: architecture - follow button uses isMain, 400 is not found
- `4de5e18` 2026-12-17 markets-display-fixes: hero and follow button on the same main market, main market needs selections, line labels by value, noindex on the error page
- `da62ee8` 2026-12-17 markets-display-fixes: architecture - hero on the main market, main market needs selections, noindex error page

## Verification

2026-12-17 (second review): `pnpm lint` and `pnpm test` pass: client 104, sports 270, core 712 (5 skipped), api 531, worker 116 (32 skipped), redis 40, db 2; after the `/code-review` fixes, client 107 and client tsc clean.

2026-12-17: client tsc clean, 99 tests pass. Other workspaces untouched.

`pnpm lint` and `pnpm test` pass on the branch (2026-12-16): client 58, core 706 (5 skipped), api 515, sports 269, worker 116 (32 skipped), redis 40, db 2. The worker `odds-email-gate` test and the api `user/me` rate-limit test are timing-sensitive and failed once each under load on an unchanged tree; they passed on re-run.

## Open issues & follow-ups

- Merging with #83 (`watchlist-ux`, also changes `event-markets-client.tsx` and has its own main-market follow commit): code conflict; resolve it with this branch's `isMain` rule.
- Vendors served by the external sports service (not the odds feed) get their `match_result` mark from that service; whether it also skips a main market without selections wasn't checked.
