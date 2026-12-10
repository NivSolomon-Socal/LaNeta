import { DEFAULT_EMAIL_MIN_INTERVAL_MS, OddsEventNotFoundError, runOddsWatchlist, type OddsWatchlistStats } from "@laneta/core/odds-watchlist";
import { emitToAdmins } from "@laneta/core/realtime";
import type { CronJob } from "./cron";

// The odds watchlist, laneta-server services/scheduler/oddsWatchlistScheduler.js: every 30 minutes
// it reads the watched selections, fetches their current odds, and tells users when a price moved
// or reached their target. The sports service is reached through our own API
// (GET /api/sports/event/:id/odds, which caches each answer for 180 s).

/** laneta-server's cron expression: every 30 minutes (Mexico City time, the runner's default zone). */
export const ODDS_WATCHLIST_SCHEDULE = "*/30 * * * *";
/** One event's odds; the sports service itself answers within seconds. */
export const ODDS_FETCH_TIMEOUT_MS = 30_000;

export interface FetchEventOddsOptions {
  /** Base URL of apps/api, e.g. http://api.railway.internal:8080. */
  apiUrl: string;
  /** INTERNAL_API_KEY: identifies the worker and skips the per-IP rate limit. */
  apiKey: string;
  eventId: string;
  marketType: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

/**
 * GET /api/sports/event/:eventId/odds?marketType= and returns the body as it is (the sports
 * service's raw answer, read by extractSelections). Throws OddsEventNotFoundError on a 404
 * (the event isn't in the feed any more) and an Error on any other failure.
 */
export async function fetchEventOdds(options: FetchEventOddsOptions): Promise<unknown> {
  const doFetch = options.fetch ?? fetch;
  const url = new URL(`/api/sports/event/${encodeURIComponent(options.eventId)}/odds`, options.apiUrl);
  url.searchParams.set("marketType", options.marketType);

  const response = await doFetch(url, {
    headers: { "x-api-key": options.apiKey, accept: "application/json" },
    signal: AbortSignal.timeout(options.timeoutMs ?? ODDS_FETCH_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (response.status === 404) throw new OddsEventNotFoundError(options.eventId);
  if (!response.ok) {
    const reason = text(body?.error) ?? response.statusText;
    throw new Error(`GET ${url.pathname} answered ${response.status}${reason ? `: ${reason}` : ""}`);
  }
  if (!body || body.success !== true) throw new Error(`GET ${url.pathname} answered without success: true`);
  return body;
}

export interface OddsWatchlistJobDeps {
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  run?: typeof runOddsWatchlist;
  emit?: typeof emitToAdmins;
}

const ON = new Set(["on", "true", "1", "yes"]);
const OFF = new Set(["off", "false", "0", "no"]);

export interface OddsEmailSettings {
  emailsEnabled: boolean;
  emailMinIntervalMs: number;
}

/**
 * The offline email's settings. `ODDS_MOVEMENT_EMAILS`: on (default) or off, so the emails can be paused
 * without a deploy of code; online users still get the live event. `ODDS_EMAIL_MIN_HOURS`: at most one
 * email per user this often (default 3, decimals allowed). Anything else is an error, so a typo shows up
 * in /health instead of silently turning the emails on or the limit off.
 */
export function oddsEmailSettings(env: Record<string, string | undefined>): OddsEmailSettings {
  const switchValue = env.ODDS_MOVEMENT_EMAILS?.trim().toLowerCase();
  if (switchValue && !ON.has(switchValue) && !OFF.has(switchValue)) throw new Error(`ODDS_MOVEMENT_EMAILS must be on or off, not "${env.ODDS_MOVEMENT_EMAILS}"`);
  const hoursValue = env.ODDS_EMAIL_MIN_HOURS?.trim();
  let emailMinIntervalMs = DEFAULT_EMAIL_MIN_INTERVAL_MS;
  if (hoursValue) {
    const hours = Number(hoursValue);
    if (!Number.isFinite(hours) || hours <= 0) throw new Error(`ODDS_EMAIL_MIN_HOURS must be a number of hours above 0, not "${env.ODDS_EMAIL_MIN_HOURS}"`);
    emailMinIntervalMs = Math.round(hours * 60 * 60 * 1000);
  }
  return { emailsEnabled: !switchValue || ON.has(switchValue), emailMinIntervalMs };
}

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/**
 * The `odds-watchlist` cron job. Doesn't run when the worker starts (neither did
 * laneta-server's). Needs API_URL and INTERNAL_API_KEY. A run where every event failed
 * throws, so /health shows it; single failed events are only logged.
 */
export function oddsWatchlistJob(deps: OddsWatchlistJobDeps = {}): CronJob {
  const env = deps.env ?? process.env;
  const run = deps.run ?? runOddsWatchlist;
  const emit = deps.emit ?? emitToAdmins;
  return {
    name: "odds-watchlist",
    schedule: ODDS_WATCHLIST_SCHEDULE,
    run: async () => {
      const apiUrl = required(env, "API_URL");
      const apiKey = required(env, "INTERNAL_API_KEY");
      const emails = oddsEmailSettings(env);
      const started = Date.now();
      const stats: OddsWatchlistStats = await run({
        ...emails,
        fetchOdds: (eventId, marketType) => fetchEventOdds({ apiUrl, apiKey, eventId, marketType, fetch: deps.fetch }),
      });
      // laneta-server told the admin dashboard after each run that had something to check.
      if (stats.selectionsWatched > 0) {
        emit("watchlist:updated", {
          eventsChecked: stats.eventsChecked,
          selectionsWatched: stats.selectionsWatched,
          notificationsSent: stats.notificationsSent,
          duration: `${((Date.now() - started) / 1000).toFixed(2)}s`,
        });
      }
      if (stats.allFailed) throw new Error(`odds fetch failed for all ${stats.eventsFailed} events that could be checked: ${stats.firstError}`);
    },
  };
}
