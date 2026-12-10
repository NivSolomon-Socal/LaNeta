# @laneta/telegram-bot

The La Neta Telegram bot: hot games, upcoming games per sport, odds from Caliente and Winner with affiliate links, and a saved-games list. Plain Node + TypeScript (grammY), its own Railway service. Ported from `laneta-server/telegram-bot`.

## Run it

```bash
cp .env.example .env     # fill it in
pnpm --filter @laneta/telegram-bot dev
```

`BOT_MODE=longpoll` (the default) needs no webhook. For production set `BOT_MODE=webhook` and run `pnpm rotate-webhook` after each deploy that changes the URL or the secrets.

## What it does

| Command | Does |
|---|---|
| `/start [payload]` | Welcome and the pinned keyboard. Sets the user's `area` from the deep link (`e_<sport>_<id>`, `c_<channel>`, `cp_<channel>_<post>`) and gets a `clickId` / `network` when they have none |
| `/hot` | The top 5 hot games as buttons; a tap shows the card |
| `/futbol` `/basquet` `/tenis` `/box` `/americano` `/beisbol` (and the English aliases) | Upcoming games of the sport, 10 per page; a tap shows the card |
| `/watchlist` | Saved games, soonest first, each with a remove button |
| `/menu` `/settings` `/help` | Keyboard, settings, help |
| `/stop` | Stops messages (`isBlocked`); `/start` brings them back |
| `/privacy` | Deletes the user's data (their bet clicks stay, unlinked) |

A card shows Caliente's odds and Winner's, with the implied win probability, "bet" buttons with the user's `var1` / `var2` / `area` tracking, and a save button. Winner's odds are generated as laneta-server did (`src/lib/competitor-odds.ts`).

## Where the data comes from

Events, hot games and odds come from the La Neta API (`apps/api`) over HTTP: `GET /api/top-events` and `GET /api/sports/event/:id/markets` (the neutral format of `@laneta/sports`). Set `LANETA_API_URL`, and `INTERNAL_API_KEY` (the API's) so the bot's calls skip its per-IP rate limit. The bot has no vendor code: the API's cache and vendor configuration apply to it.

Tennis and box have no events in the priority leagues, so their commands answer "no upcoming games", as in the old bot.

## Operations

- `GET /healthz`: 200 `{ ok: true, redis: <bool> }` when Postgres answers, 503 otherwise. Redis is optional: without it (or while it is down) the per-user rate limits (20 per minute, 60 per hour) don't apply.
- Logs carry `service: "laneta-bot"`.
- Blocked users: `SELECT * FROM "TelegramUser" WHERE "isBlocked" = true;`
- The webhook is protected twice: the secret in its path (anything else is a 404) and Telegram's secret header, which grammY checks.

## Tests

`pnpm test` (vitest). The handler tests use the `laneta_test` database like the other workspaces; the sports API is replaced by a fake gateway.
