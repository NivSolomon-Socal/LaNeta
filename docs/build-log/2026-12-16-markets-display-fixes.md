# Markets display fixes: event page not-found/retry, handicap lines, hero group, follow on the main market

| | |
|---|---|
| **Status** | 🔵 branch only (no PR yet; will target `client`) |
| **Branch** | `markets-display-fixes` |
| **PR** | none |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-16 |
| **Last logged commit** | `bb761ec` markets-display-fixes: architecture - client merged in, nothing architectural |
| **Tests** | client 58, core 706 (5 skipped), api 515, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-16) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

The event page (`/event/[eventId]`) of the migrated client showed wrong or missing things compared with laneta-client-main: any fetch failure looked like "event not found", markets with a handicap or total line (e.g. "Total de goles" +2.5) were indistinguishable, the hero market's other group members were dropped, and the odds-follow button appeared on whatever market came first, while the server's odds alerts only watch the sport's main market (first market of the sport's main `mkt_sort`, else the first). Gaps 10, 12, 13 and 16 of the client gap list.

## Goals

1. The not-found page shows only for a 404; any other failure shows a retry message (gap 16).
2. The follow button shows only on the market the server's odds watchlist compares (gap 10), by one rule shared with the server.
3. The hero market's group siblings are listed; only the hero market itself is skipped (gap 13).
4. A market's handicap/total line is shown in the hero, the list and the bet panel (gap 12).

## Non-goals

- The hero keeps showing `markets[0]` (not changed).
- No change to the server rule or to `packages/*`.

## Anti-goals

- A selection of a non-main market must never be followable (the server would match its name against the main market's selections and alert on the wrong price).
- While searching (a filtered list) a non-main market must not become "main" just because it is first.

## Design

### Event page (`apps/client/src/app/event/[eventId]`)
- `page.tsx` + `src/lib/event-markets-fetch.ts` (`loadEventMarkets`): a 404 from the markets route renders the not-found page; any other failure renders a retry message.
- `event-markets-client.tsx`: the hero is `markets[0]` (`heroMarket`); `listGroups(marketGroups, heroMarketId)` drops only that market from the list, not its group.
- `marketLabel(market)` (`src/lib/event-markets.ts`) appends the handicap/total line unless the name already has it; used in the hero, the list, and the bet panel.

### One main-market rule (`src/lib/event-markets.ts`)
Server rule: core `extractSelections` takes the first market with selections whose `mkt_sort` is the sport's type (`MARKET_TYPE_BY_SPORT` in `packages/core/src/odds-watchlist/check.ts`, same table as `mainMarketType` in `packages/sports`), else the first market with selections; the sports service marks the same market `type: "match_result"`.
- `MAIN_MARKET_TYPE_BY_SPORT`, `mainMarketType(sportCode)` and `findMainMarket(markets, sportCode, { fallback })` implement it for the raw feed markets the event page receives (`mkt_sort`, `Seln`).
- The follow button shows where `market.mkt_id === followMarketId`, `findMainMarket(markets, event.sportCode, { fallback: !initialSearch })`. While searching, the list is filtered, so only a real main-type market counts (no fallback). If the main market is not the hero, it shows in the list with its follow button.
- **Why the helper lives in the client:** `apps/client` depends on no workspace package and does not transpile them (no `transpilePackages`), and `packages/core` pulls in Prisma. The table is therefore copied (it was already duplicated between core and sports) and locked by a client test; if core's table changes, that test must change with it. `mainMarket` in `sports-format.ts` (by neutral `type`) is the same rule on the sports service's neutral shape (dashboard cards), not used by the event page.

## Changelog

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
| `apps/client/src/lib/event-markets-fetch.ts` | `loadEventMarkets`: 404 vs other failures |
| `apps/client/src/lib/event-markets.ts` | `marketLabel`, `listGroups`, main-market rule |

Commits, oldest first (`git log --no-merges client..HEAD`):

- `9ad928e` 2026-12-16 markets-display-fixes: show not-found only for a 404, retry message otherwise (gap 16)
- `f3da123` 2026-12-16 markets-display-fixes: show odds-follow button only on the main market (gap 10)
- `2103d27` 2026-12-16 markets-display-fixes: list the other markets of the hero market's group (gap 13)
- `a31dc28` 2026-12-16 markets-display-fixes: show handicap/total line for single markets, hero and bet panel (gap 12)
- `fb8d64d` 2026-12-16 markets-display-fixes: follow button follows the server's main-market rule, shared table locked by tests (gap 10)
- `d9e884a` 2026-12-16 Merge branch 'client' into markets-display-fixes
- `bb761ec` 2026-12-16 markets-display-fixes: architecture - client merged in, nothing architectural

## Verification

`pnpm lint` and `pnpm test` pass on the branch (2026-12-16): client 58, core 706 (5 skipped), api 515, sports 269, worker 116 (32 skipped), redis 40, db 2. The worker `odds-email-gate` test and the api `user/me` rate-limit test are timing-sensitive and failed once each under load on an unchanged tree; they passed on re-run.

## Open issues & follow-ups

- Core's and the client's market-type tables are separate copies; only the client test locks the values, nothing compares them with core automatically.
- Whether the feed always lists the main market first (so hero and follow market coincide) was not checked against live data.
