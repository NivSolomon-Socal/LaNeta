# Top events: the rest of laneta-server's sports behaviour, stacked on `sports`

| | |
|---|---|
| **Status** | 🟡 merged into `sports` (#66); reaches `main` with #10 |
| **Branch** | `top-events` |
| **Stacked on** | `sports` ([#10](https://github.com/NivSolomon-Socal/LaNeta/pull/10)); merged into it on 2026-12-10, so it is no longer a separate branch to review |
| **PR** | [#66](https://github.com/NivSolomon-Socal/LaNeta/pull/66) into `sports`, merged with a merge commit (`f24f0a1`). It reaches `main` with #10, which must also be merged with a merge commit |
| **Dates** | started 2026-12-10 |
| **Last updated** | 2026-12-10 |
| **Last logged commit** | `11ca6e7` Merge origin/sports into top-events; retries and concurrency for the feed and model calls |
| **Tests** | `@laneta/sports` 254, `@laneta/api` 450, `@laneta/core` 437 (`pnpm turbo lint test build --force`, 12/12) |
| **Depends on** | `sports` (#10): `SportsProvider`, the registry, `withSportsCache`, `@laneta/redis` |

## Why
`sports` (#10) ports the routes, but the data comes from the deployed La Neta sports service, so everything laneta-server did *behind* those routes was left out: the direct feed client, the top-events pipeline (extraction, AI ranking, odds, accumulation), `POST /api/top-events/populate` and the scheduler's logic. The user asked to bring "all the missing parts" so sports is as complete as in laneta-server, and to build them here even where the infrastructure (the worker) isn't ready.

## Goals
1. The sports routes can run without the external sports service, reading the odds feed directly like laneta-server did.
2. The top-events pipeline and the scheduler's accumulation exist and are tested, with the worker as the only thing missing.
3. `POST /api/top-events/populate` exists.
4. Nothing in the existing sports service path changes.

## Non-goals
- `apps/worker` wiring: the cron, the hot-game alert email, the `scheduler:completed` socket event (the worker isn't on `main`).
- `ssrDataService` / `ssrMiddleware` (they belong to `apps/client`), `competitorOdds`.
- A lock against cache stampedes around `fetchTopEvents` (the sports cache wrapper already stores the whole answer for 15 minutes).

## Anti-goals
- Vendor names in code (`grep -ri` for them over the sports code stays empty).
- Calling the model or the feed from tests.

## Design
- **Providers.** A vendor listed in `SPORTS_FEED_VENDORS` (also in `SPORTS_VENDORS`, with `SPORTS_FEED_URL`) is served by `createOddsFeedProvider`; every other vendor still goes through the sports service. `SPORTS_API_URL` / `SPORTS_API_KEY` are only needed when some vendor uses the service. Both kinds are wrapped by `withSportsCache`.
- **Odds feed** (`packages/sports/src/odds-feed/`): `client.ts` (XML over `GET /odds_feed?key=`, parsed with laneta-server's xml2js options, 10 s, errors are ours with the feed's message only in `upstreamMessage`), `feed.ts` (the six raw-feed routes; unknown sport / league / event is a 404, a real sport with no events an empty sport, as in the new API), `provider.ts` (`topEvents`, `eventMarkets`, `populate`).
- **Pipeline** (`packages/sports/src/top-events/`): `leagues.ts` (priority leagues, market type per sport), `dates.ts`, `extract.ts` (window, priority, women's filter), `enrich.ts` (main market and selections, win probability, 3 calls at a time), `rank.ts` (the model call is injected; `createChatCompleter` posts to an OpenAI-style API, "sonar-pro", temperature 0.2, 2500 tokens, 60 s; any failure falls back to the first events), `pipeline.ts` (`fetchTopEvents`, `refreshEventIds`, accumulation in Redis for 7 days, `runAccumulation` 3-7 days ahead and 10 picks a run, `buildTopEventsResponse`), `runner.ts` (one run at a time, last result and stats).
- **State** lives in the same store as the cache (Redis; in memory, lost on restart, without it), under `sports:<vendor>:`.
- **`populate`** is an optional capability of `SportsProvider`. The sports-service provider POSTs the service's own endpoint; the odds-feed provider runs the runner and answers with laneta-server's body.
- **Route:** `POST /api/top-events/populate?vendor=`.

## Calls made by Claude
- **Admin-only populate.** laneta-server only rate-limited it, so anyone could start a model-backed run. Here it needs the admin or superadmin role (or the internal API key) and the sensitive limit (10 a minute). A deliberate difference.
- **Neutral field names are a guess.** The sports service's top-events and market shapes aren't documented in this repo, so the odds-feed provider keeps laneta-server's fields and adds `id`, `name`, `league`, `sport`, `start_time` (sport names such as "football" from a table), which is what admin hot games read. Compare with a real service answer before relying on it.
- **Model call without the SDK.** A `fetch` to the chat-completions endpoint instead of laneta-server's Perplexity SDK, so the package adds only `xml2js`.
- **Direct feed reverses an earlier decision** (`a24b6d9` moved sports onto the service). Both paths coexist; nothing existing changed.

## Implementation
- Commits: `4d11d98` odds feed client and provider, the pipeline, `populate`; `fe60b10` the populate route and feed vendors in the sports config.
- Files: `packages/sports/src/{odds-feed,top-events}/*`, `provider.ts`, `cache.ts`, `sports-service/{client,provider}.ts`, `apps/api/lib/sports.ts`, `apps/api/app/api/top-events/populate/route.ts`, `apps/api/.env.example`, tests next to each.

## Verification
- `pnpm turbo lint test build --force`: 12/12. New tests: odds feed (client 8, raw feed 8, provider 9), pipeline pieces (dates, extraction, enrichment, ranking, accumulation, response, runner), `populate` on both providers and through the cache, the route (6) and the sports configuration (5).
- Not run: against the real odds feed or the model API (no keys here), and Newman. The XML parsing is tested on hand-written XML, so check one real answer.

## Open issues & follow-ups
- Wire in `apps/worker` once it's on `main`: the `ACCUMULATION_CRON` job calling `runner.run()`, `onNewGames` = the hot-game alert email, `scheduler:completed` to the admin room, and `setHotGameAlertTrigger`.
- Confirm the sports service's field names (see Calls made by Claude).
- `ssrDataService` / `competitorOdds`: decide whether the client needs them.

## Changelog

### 2026-12-10: first version
- **Why:** the user asked to bring all of laneta-server's missing sports parts, stacked on `sports`. **Asked by:** the user.
- **Changed:** everything above.
- **Commits:** `4d11d98`, `fe60b10`.
- **Checked:** `pnpm turbo lint test build --force` 12/12; sports 219, api 376.

### 2026-12-10: review fixes: sports merged in, retries, feed concurrency
- **Why:** PR #66 conflicted with `sports` after its cache, rate-limit, email-log and `main` merges; the user asked to resolve it, test, and check rate limiting and retries. **Asked by:** the user.
- **Changed:**
  - `origin/sports` merged in (one conflict, `current-architecture.md`).
  - `retry.ts`: shared helpers. Only transient failures are retried (network error, 429, 502, 503, 504); a timeout never is, because a second 10-60 s wait only makes a slow request slower. Wait: 2^(n-1) x base +-25%, or the upstream's `Retry-After`; if that is longer than the longest accepted wait, no retry and the caller gets it.
  - Odds feed client: 2 retries (300 ms, then 600 ms, max 3 s). 429 that doesn't clear → our 503 "Odds feed is busy" with `retryAfter` (30 s when the feed gives none), which the routes send as `Retry-After`; 502-504 → 503 "unavailable". 400, 403, 404, 500, 501 and bad bodies are not retried.
  - Model call (`createChatCompleter`): 1 retry on network error, 429 or 5xx (1 s, `Retry-After` up to 10 s). If it still fails, ranking falls back to the first events as before.
  - League feeds are fetched 4 at a time (`LEAGUE_CONCURRENCY`; laneta-server fired all 12 at once), odds 3 at a time as before.
  - Rate limits unchanged: `GET /api/top-events` 20 a minute per IP (from `sports`), `POST /api/top-events/populate` 10 a minute and admin only, one run at a time (409), general 100 a minute in `proxy.ts`.
- **Not changed:** the sports-service client (`sports` branch) has no retry: a 429/503 there is passed on as our 503 with `Retry-After`.
- **Checked:** `pnpm turbo lint test build --force` 12/12 (sports 254, core 437, api 450). `core`'s `segments/service.test.ts` ("counts add up") counts every user in the shared test database, so it fails when another test file creates users at the same moment; it passes alone. It comes from `main`'s admin core, not this branch.

### 2026-12-10: PR #66 merged into `sports`
- **Why:** the user asked to merge #66 into #10 so the sports review is one PR. **Asked by:** the user.
- **Changed:** nothing in the code. #66 was `CLEAN`, so there were no conflicts; GitHub merged it with a merge commit (`f24f0a1`) into `sports`. #10 now carries everything in this step. The `top-events` branch still exists on origin.
- **Not verified live:** nothing here has run against the real odds feed or model API. `e2e/live/sports-live-check.mjs` (written for this, tested against a fake API, not committed) checks the routes, odds, ranking, populate and the rate limit once the credentials are set.

