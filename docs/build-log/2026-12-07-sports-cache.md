# Sports cache: Redis cache in front of the sports provider

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `sports-cache` (from `dev`) |
| **PR** | [#49](https://github.com/NivSolomon-Socal/LaNeta/pull/49) → `dev` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `fcfd12b` sports-cache: architecture and migration tracker - sports cache |
| **Tests** | sports 128 (85 → 128 with 43 new), api 318 (313 → 318 with 5 new), core 350, redis 38, db 2, worker 11 skipped (no `TEST_REDIS_URL`) (2026-12-07) |
| **Depends on** | [Sports](2026-12-02-sports.md), [Redis](2026-12-02-redis.md) (both in `dev`) |

## Why

laneta-server cached every Caliente feed read for 180 s and the `/api/top-events` answer for 15 minutes in Redis. The new `/api/sports/*` and `/api/top-events` called the sports service on every request: a cold top-events answer takes 6–30 s, and every page view cost an upstream call.

## What we verified (2026-12-07)

Read in laneta-server (read-only):
- `services/cacheService.js` + `services/calienteApi.js`: keys `caliente:<endpoint>:<base64 of sorted params>`, **180 s**, written fire-and-forget, only after a successful call (errors throw before the write). Cached: events for a sport, events of a league (type), event markets, match markets, event odds. **Not** cached: the sports list and market types. "No sport data" for a sport's events was an error, so never cached.
- `routes/topEvents.js` + `services/topEvents/topEventsResponseBuilder.js`: the route caches its whole answer as `top-events-response:days:<d>:odds:<bool>` for `RESPONSE_TTL_SEC` = **900 s** (a warmer refreshed it every 3 min). The pieces it is built from are cached longer: event list `top-events:days:<d>:ai:<bool>:odds:false` for 1 h (the setter's default is 86400 s, but the caller passes 3600), hot games 1 h, accumulated hot games 7 days. Those pieces now live in the sports service, which also keeps `POST /populate`.
- Smoke test on port 3944 against the real sports service with Redis: `/api/sports/list` 0.74 s → 0.003 s on the second call, `/api/top-events?days=1` 7.0 s → 0.002 s; keys `sports:<vendor>:sports:<hash>` (TTL 163 s left) and `top-events:<vendor>:<hash>` (890 s left); `/api/sports/ZZZZ` still 404. The two keys were deleted afterwards.

## Goals
1. Successful provider reads are cached with laneta-server's TTLs: 180 s for feed reads, odds and markets; 900 s for the top-events answer.
2. Keys contain the vendor and every parameter that changes the answer, with a stable hash.
3. Errors (404s included) and the empty answers laneta-server didn't cache are not stored; 404 behaviour unchanged.
4. A Redis outage never fails a request; without `REDIS_URL` it still works.
5. `@laneta/sports` doesn't depend on Redis.

## Non-goals
- Invalidation route (e.g. clearing `top-events:*` after a populate): not needed now; `deleteByPrefix` in `@laneta/redis` makes it a small follow-up.
- `POST /api/top-events/populate`: stays on the sports service.
- A Redis lock against stampedes across instances (laneta-server's `lock:top-events:*`): an in-process in-flight map covers one instance; the sports service has its own caches.

## Anti-goals
- A cached error or empty sport hiding real data for minutes.
- A Redis problem turning into a failed sports request.
- Answers from one vendor served for another.

## Approaches
**A. Cache in the API layer (`lib/sports.ts`).** Simple, but every route would build keys itself, and the cache couldn't see what the provider knows about empty answers.
**B. Cache inside the sports-service provider, at the HTTP client level.** Closest to laneta-server (cache raw upstream answers), but only covers one provider and would store answers the not-found logic later turns into 404s.
**C. A `withSportsCache` decorator in `@laneta/sports` around any provider, with an injected cache (picked).** Works for every vendor's provider, sits above the not-found logic (so only final successful answers are stored), keeps the package free of Redis (the cache is a two-method interface `@laneta/redis`'s `Cache` satisfies), and the API decides Redis vs memory. Picked by Claude, within the options the user's brief allowed.

## Design

### Package (`packages/sports/src/cache.ts`)
- `withSportsCache(provider, { vendor, cache, cacheable?, onError? })` returns a `SportsProvider` with the same methods (and no `feed` if the provider has none).
- Keys: `sports:<vendor>:<operation>:<hash>` (`operation` = `sports`, `eventsForSport`, `eventsForLeague`, `marketTypes`, `matchMarkets`, `eventOdds`, `eventMarkets`) and `top-events:<vendor>:<hash>`. The hash is SHA-256 (first 32 hex) of the sorted `[name, value]` pairs, undefined values dropped; an empty `search` counts as none. Top events hash all of `days`, `timezone`, `odds`, `ai` (laneta-server's key ignored `ai`).
- TTLs `SPORTS_CACHE_TTL`: `feed` 180, `topEvents` 900.
- Read: a cached value is used only if it is `{ success: true, ... }`. Write: fire-and-forget after a successful load, skipped when `cacheable(operation, body)` is false. Errors are thrown before any write.
- Cache failures (rejected or thrown `getJson`/`setJson`) are logged through `onError` (default `console.warn`) and the call loads from the provider.
- Identical calls in flight share one promise (per vendor, per instance); a failure reaches every waiter and frees the key.
- `sportsServiceCacheable` (sports-service provider): refuses `eventsForSport` answers without events (the empty sport the provider answers for a real sport with no events). Everything else successful is stored.

### API (`apps/api/lib/sports.ts`)
- `providerFor` wraps each vendor's provider with `withSportsCache(..., { vendor, cache: sportsCache(), cacheable: sportsServiceCacheable })`.
- `sportsCache()`: `RedisCache` on the shared client (no key prefix; keys carry their own) when `REDIS_URL` is set, else `MemoryCache` with a one-time warning. `setSportsCache` replaces it in tests.

### Deliberate changes from laneta-server
- The sports list and market types are cached too (180 s); laneta-server called the feed every time. They change rarely and the brief asked for lists.
- Keys include the vendor and every parameter (old top-events key ignored `ai`; there was no `timezone`).
- Bodies are returned unchanged; laneta-server added `_cache: { cached, ttl, ... }`. The sports service's own `cache` field passes through as stored.

### Config
No new env vars. `REDIS_URL` now also enables the shared sports cache.

## Ops, in order
1. Nothing required. With `REDIS_URL` set (as for rate limits) the cache is shared across instances.

## Calls made by Claude
- Top events TTL 900 s, not ~24 h: the brief estimated "about 24 h", but the old route cached its answer for 900 s; the 24 h figure is only the default of a setter whose caller passes 1 h, for data the sports service now owns (2026-12-07).
- Cache as a decorator in `@laneta/sports` with an injected two-method interface (2026-12-07).
- `MemoryCache` (per instance) without `REDIS_URL`, like the rate limiter, rather than no cache (2026-12-07).
- Sports list and market types cached at 180 s although laneta-server didn't cache them (2026-12-07).
- In-process sharing of identical in-flight calls (2026-12-07).

## Changelog

### 2026-12-07: first version
- **Why:** parity with laneta-server's Redis cache in front of the sportsbook feed and top events. **Asked by:** the user.
- **Changed:** `/api/sports/*` and `/api/top-events` answers now come from the cache when a successful identical call was made within 180 s / 900 s.
- **Commits:** `91e41f5` sports-cache: Redis cache in front of the sports provider; `fcfd12b` sports-cache: architecture and migration tracker - sports cache.
- **Files:** `packages/sports/src/cache.ts` (new), `packages/sports/src/cache.test.ts` (new), `packages/sports/src/sports-service/provider.ts` (`sportsServiceCacheable`), `packages/sports/src/index.ts`, `apps/api/lib/sports.ts` (wiring), `apps/api/lib/sports-cache.test.ts` (new), `apps/api/app/api/top-events/route.ts` (comment), `docs/architecture/current-architecture.md`, `MIGRATION.md`.
- **Tests:** sports 85 → 128, api 313 → 318.
- **Checked:** `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm test`, `pnpm build` all green; smoke test above.

## Implementation

| Commit | Subject |
|---|---|
| `91e41f5` | sports-cache: Redis cache in front of the sports provider |
| `fcfd12b` | sports-cache: architecture and migration tracker - sports cache |

Tests:
- `packages/sports/src/cache.test.ts`: key shape and stability; per operation, a second identical call is a hit with the right TTL; a different parameter, option or vendor misses; errors and refused answers aren't stored; a bad cached value is ignored; in-flight sharing; cache rejecting, throwing, or down like `RedisCache` falls back to the provider; `sportsServiceCacheable`.
- `apps/api/lib/sports-cache.test.ts`: the real wiring (env → registry → cache → stubbed fetch) with `MemoryCache`: hits, vendor separation, TTLs 180 / 900, 404s and 503s not cached, the empty sport not cached.

## Verification
- `pnpm lint`, `pnpm test`, `pnpm build`: green (test DB `laneta_test_sports_cache`, dropped afterwards).
- Smoke test: see What we verified.
