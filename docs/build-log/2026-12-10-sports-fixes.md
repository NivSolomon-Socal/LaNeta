# Sports fixes (2026-12-10)

Three fixes on the `sports` branch (PR #10). Commits: `b6d904c` (cache and rate limit), `34903d4` (email log), `edfdfaf` (docs).

## 1. `/api/top-events`: one in-flight call per key

**Problem.** The top-events entry is cached for 15 minutes. When it expired, every request that arrived during the refill (about 30 s, because the sports service is slow) found an empty cache and made its own slow call to the sports service. Many users at once meant many parallel slow calls.

**Fix.** `withSportsCache` in `packages/sports/src/cache.ts` keeps a `Map<string, Promise<SportsBody>>` of calls in progress, keyed by the cache key.

- On a miss, a request first looks in the map. If a call is already running for that key, it waits for that promise. Otherwise it starts the provider call and stores the promise.
- The first call writes the result to the cache. The map entry is removed in `.finally`, whether the call succeeded or failed.
- If the call fails, every waiting request gets the same error. Nothing is cached, so the next request tries again.

**Limits.**

- The map lives in one process. With several API instances, each makes at most one call per key, not one in total.
- A request that waits takes as long as the call it joined.

## 2. Time zone normalised before the cache key

**Problem.** `?timezone=` accepted any upper/lower-case spelling (`america/mexico_city`, `AMERICA/MEXICO_CITY`, …), and each spelling got its own cache key. Anyone could skip the cache on purpose by changing the case, and force a slow call each time.

**Fix.**

- New `packages/sports/src/timezone.ts`: `normalizeTimeZone(tz)` returns the canonical IANA name through `Intl.DateTimeFormat(undefined, { timeZone }).resolvedOptions().timeZone`, or `null` if it isn't a valid zone.
- `topEventsCacheKey` uses the canonical name, so all spellings share one key. If normalising fails, it falls back to the lower-cased input.
- `topEventsOptions` in `apps/api/lib/sports.ts` replaces the old `validTimeZone`. It rejects values longer than 64 characters, then calls `normalizeTimeZone`. An invalid zone returns 400 (`Invalid timezone: must be an IANA time zone, e.g. America/Mexico_City`). A valid one is passed on in its canonical form.

## 3. Stricter rate limit on the route

The general limit in `proxy.ts` is 100 requests per minute. For top-events that is too loose, because a cache miss is expensive.

- `RATE_LIMITS.topEvents` in `apps/api/lib/rate-limit.ts`: 20 requests per 60 s.
- `app/api/top-events/route.ts` wraps the handler in `withRateLimit(…, RATE_LIMITS.topEvents)`. `withRateLimit` returns a `(req, ctx)` handler, so the route exports `GET = (req) => limited(req, undefined)`.
- Over the limit the route returns 429.

## 4. User email removed from email logs

**Problem.** `EmailLog.recipient` stored the user's email address in the log table.

**Fix.**

- `packages/db/prisma/schema.prisma`: `recipient` removed from `EmailLog`.
- Migration `20261210100000_remove_email_log_recipient`: `ALTER TABLE "EmailLog" DROP COLUMN "recipient";`. This **deletes existing data** in that column.
- `packages/core/src/email/service.ts` and `odds-movement.ts` no longer write it.
- Where an admin needs the address, it should come from `user.email` through the log's user relation.

**Admin code from `main` (merged in `d65003d`).** `main` had admin code that still used the column, so it was changed here:

- `listEmailLogs` (`packages/core/src/admin/email-ops.ts`): search matches `user.email`, `sortBy=recipient` sorts by `user.email`, and the response and CSV no longer have a `recipient` field (`userEmail` stays in the CSV). An admin client that reads `recipient` from `/api/admin/email/logs` must read `user.email` instead.
- Campaign sends (`campaigns/service.ts`) no longer write it.

**Follow-up outside this branch.** The worker branch's hot-game and odds alert emails must stop writing `recipient`.

## Tests

- `cache.test.ts`: single-flight behaviour (6 tests: joined calls, shared failure, nothing cached on failure, separate keys, map cleaned up) and key spellings.
- `timezone.test.ts`: valid, invalid and differently-cased zones.
- `apps/api/app/api/sports/routes.test.ts`: zone spellings share one cache entry, invalid zone returns 400, the 21st request in a minute returns 429. The tests use `MemoryRateLimiter`.
- Email tests: fixtures no longer set `recipient`. New assertions check that the stored log row doesn't contain the address.

`pnpm turbo lint test build` passed 12/12 after merging `main` (sports 147 tests, api 439, core 437, redis 38, db 2). `core`'s `segments/service.test.ts` counts every user in the shared test database and can fail when other test files run at the same time; it comes from `main`'s admin core and passes alone.

## Not covered

- The single-flight map is per process (see above).
- The `top-events` stacked branch is based on the older `sports` commit and doesn't include these fixes yet.
