# Telegram bot: `apps/telegram-bot`

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `telegram-bot` |
| **PR** | #69 |
| **Dates** | started 2026-12-10 |
| **Last updated** | 2026-12-13 |
| **Last logged commit** | `0d92ce9` merge main in (sports #10) |
| **Tests** | db 2, core 305, api 382, redis 38, sports 269, telegram-bot 104, all passing (2026-12-13, after merging `main`) |
| **Depends on** | db (#2), redis (#8). Reads events and odds from the `sports` API (#10) at run time, not in code |

## Why
The bot still lives in `laneta-server/telegram-bot` and imports the old server's services. The target has it as its own Node service in the monorepo.

## Goals
1. Every command, callback, middleware and operation of the old bot works the same: `/start` (deep links, click fallback), `/hot`, six sport lists with pagination, `/watchlist`, `/menu`, `/settings`, `/help`, `/stop`, `/privacy`, persistent keyboard, long polling and webhook (path + header secret), `/healthz`, `rotate-webhook`.
2. The branch builds and merges on its own from `main`.

## Non-goals
- Channel posting: the old bot never used `TelegramChannel` / `ChannelPost` either (only `channelShortId` and the `c_` deep links exist).
- Daily stats (removed from the new system by the user).

## Approaches
**A. Import `@laneta/sports`.** It exists only on `sports` #10, so the branch would have to be stacked on it.
**B. Read the sports API over HTTP (picked).** The bot is a separate service, so it calls `GET /api/top-events` and `GET /api/sports/event/:id/markets` (neutral format) with `X-API-Key`. The branch is independent of #10 in code, and the API's cache and vendor config apply. It needs #10 deployed to show data. Picked by Claude, in line with the user's "build it on main, merged after #10".

## Design
- `src/lib/sports.ts`: HTTP gateway (swappable in tests); `services/normalizeEvent.ts` maps the neutral format to the bot's event (sport names, home/draw/away from the `match_result` market, draw = the selection named "Draw"); `services/events.ts` lists sport events (top events, 5 days, filtered by sport, deduplicated, soonest first), hot games (7 days) and an event's odds.
- Ported as pure code: `lib/competitor-odds.ts` (Winner's generated odds, same hash and seeds as laneta-server), `lib/affiliate.ts` (`buildAffiliateUrl`, `fetchClickFallback`).
- Changes from the old bot, all deliberate: Express replaced by `node:http`; Redis is optional and the rate limit fails open (the old one threw); empty env values (`KEY=` in `.env`) are read as unset; `/healthz` returns 200 with `redis: false` when only Redis is down; `BASE_URL` renamed `SITE_URL` (Vitest sets `BASE_URL="/"`); the old tests that no longer matched the code (`/hot` expected 6 replies) were rewritten to the real behaviour.
- Kept as it was: Spanish texts, callback data (including the scope-less `wl:` form), limits (20/min, 60/h), the card layout, `isSaved` never true.

## Changelog

### 2026-12-10: first version
- **What:** the whole app, with its README, `.env.example` and tests. **Who asked:** the user ("transfer the telegram-bot service ... with all the functionality & logic", "build it on main").
- **Commits:** `15a35be`.
- **Tests:** unit (env, deep links, i18n, channel short id, Winner odds, affiliate URL and fallback, card, normalizer, gateway and events, rate limit, server), handler tests on the test DB (`/start`, hot, sports, callbacks, watchlist, account commands, error handler) and the whole bot through grammY's `handleUpdate` with Telegram's API recorded.
- **Checked:** `pnpm lint`, `build`, `test` for the repo; the app started in webhook mode: `/healthz` 200 with Postgres and Redis up, wrong path secret 404, clean shutdown.

### 2026-12-13: `main` merged in (sports #10)
- **What:** `origin/main` (`37269e8`, sports #10) merged into the branch. **Who asked:** the user ("update main version & resolve conflicts in all of the branches").
- **Conflicts:** `docs/architecture/current-architecture.md` and `docs/build-log/README.md` (both sides kept; this step renumbered 35 after top-events 34), `pnpm-lock.yaml` (main's copy, regenerated with `pnpm install`).
- **Commits:** `0d92ce9` (merge).
- **Checked:** `pnpm lint`, `test`, `build` for the whole repo: db 2, core 305, api 382, redis 38, sports 269, telegram-bot 104, all passing.

## Implementation
| Commit | Change |
|---|---|
| `15a35be` | `apps/telegram-bot` (source, tests, README, `.env.example`), lockfile |
| `0d92ce9` | Merge of `main` (sports #10): conflict resolution |
| review fixes | `withRateLimit` gets an opt-in `exemptApiKey`, used by `/api/top-events` (it was limited to 20/min for the whole bot; populate keeps counting keyed calls); 45 s top-events cache and 45 s timeout for the AI-ranked `/hot` with a no-AI fallback; `/start` clears `isBlocked`; hot cards save with scope `hot`, saved games show "Quitar"; watchlist times in Mexico City time; `BOT_AREA_SECRET` optional; README notes that league coverage is the API vendor's |

## Verification
- Whole repo on a private test DB (`TEST_DATABASE_URL`): db 2, core 276, api 254, redis 38, telegram-bot 104, all passing.
- On the shared `laneta_test`, `core` and `api` email tests fail: another branch applied `20261210100000_remove_email_log_recipient` to that database, which `main` doesn't have. Not related to this branch.
- Not run against real Telegram or a deployed API.

## Open issues & follow-ups
- `sports` #10 is merged; it needs to be deployed (`LANETA_API_URL`) to show events; until then the bot answers "no games".
- Tennis and box have no events in the priority leagues (as in the old bot).
