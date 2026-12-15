import {
  redisAlertedGamesStore,
  runHotGameAlerts,
  type AlertedGamesStore,
  type HotGame,
  type HotGameAlertResult,
  type HotGameAlertStats,
} from "@laneta/core/hot-games";
import { emitToAdmins } from "@laneta/core/realtime";
import { getSharedRedisClient } from "@laneta/redis";
import { trackEmailsSkipped, trackFeedFailed, trackTopEventsEmpty } from "../analytics";
import type { CronJob } from "./cron";

// Hot-game alerts, the alert half of laneta-server services/scheduler/topEventsScheduler.js.
// The sports service now picks the hot games (the AI selection half), so this job reads
// them from our own API (GET /api/top-events, which caches them) and emails the new ones.

/**
 * laneta-server's cron expression: Monday and Thursday at 09:00, Mexico City time
 * (the runner's default zone). Its comments said "twice daily at noon and midnight";
 * the code ran this.
 */
export const HOT_GAME_ALERTS_SCHEDULE = "0 9 * * 1,4";
/** A cold /api/top-events can take close to a minute. */
export const TOP_EVENTS_TIMEOUT_MS = 90_000;

export interface FetchHotGamesOptions {
  /** Base URL of apps/api, e.g. http://api.railway.internal:8080. */
  apiUrl: string;
  /** INTERNAL_API_KEY: identifies the worker and skips the per-IP rate limit. */
  apiKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface HotGamesAnswer {
  /** The vendor the API answered for (its default one). */
  vendor: string;
  games: HotGame[];
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

function toHotGame(raw: unknown): HotGame | null {
  if (!raw || typeof raw !== "object") return null;
  const game = raw as Record<string, unknown>;
  const id = typeof game.id === "number" ? String(game.id) : text(game.id);
  const name = text(game.name);
  const start = text(game.start_time);
  if (!id || !name || !start) return null;
  const score = Number(game.excitement_score);
  return {
    id,
    name,
    start_time: start,
    league: text(game.league),
    excitement_score: Number.isFinite(score) ? score : null,
    reason: text(game.reason),
    recommended_bet: text(game.recommended_bet),
    bet_reasoning: text(game.bet_reasoning),
  };
}

/** Node's fetch only says "fetch failed"; the reason (ECONNREFUSED, ENOTFOUND, ...) is in `cause`. */
export function describeFetchError(error: unknown, timeoutMs: number): string {
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return `no answer within ${timeoutMs / 1000} s`;
  const cause = error instanceof Error ? (error.cause as { code?: string; message?: string } | undefined) : undefined;
  const detail = cause?.code ?? cause?.message;
  const message = error instanceof Error ? error.message : String(error);
  return detail ? `${message} (${detail})` : message;
}

/** GET <API_URL>/api/top-events?days=7&odds=false and returns its `hotGames`. Throws, naming the URL, on any failure. */
export async function fetchHotGames(options: FetchHotGamesOptions): Promise<HotGamesAnswer> {
  const doFetch = options.fetch ?? fetch;
  const url = new URL("/api/top-events", options.apiUrl);
  url.searchParams.set("days", "7");
  url.searchParams.set("odds", "false");

  const target = `GET ${url.origin}${url.pathname}`;
  const timeoutMs = options.timeoutMs ?? TOP_EVENTS_TIMEOUT_MS;

  let response: Response;
  let body: Record<string, unknown> | null;
  try {
    response = await doFetch(url, {
      headers: { "x-api-key": options.apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    // The timeout also covers reading the body: a stall there is a timeout, not a bad answer.
    body = (await response.json().catch((error: unknown) => {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw error;
      return null;
    })) as Record<string, unknown> | null;
  } catch (error) {
    throw new Error(`${target} failed: ${describeFetchError(error, timeoutMs)}`);
  }
  if (!response.ok) {
    const reason = text(body?.error) ?? response.statusText;
    throw new Error(`${target} answered ${response.status}${reason ? `: ${reason}` : ""}`);
  }
  if (!body || body.success !== true || !Array.isArray(body.hotGames)) {
    throw new Error(`${target} answered without a hotGames list`);
  }
  const games = body.hotGames.map(toHotGame).filter((game): game is HotGame => game !== null);
  return { vendor: text(body.vendor) ?? "default", games };
}

export interface HotGameAlertsJobDeps {
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  store?: (vendor: string) => AlertedGamesStore;
  send?: (games: HotGame[]) => Promise<HotGameAlertResult>;
  emit?: typeof emitToAdmins;
  now?: () => Date;
}

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function defaultStore(vendor: string): AlertedGamesStore {
  const redis = getSharedRedisClient();
  if (!redis) throw new Error("REDIS_URL is not set");
  return redisAlertedGamesStore(redis, vendor);
}

/**
 * The `hot-game-alerts` cron job. Also runs when the worker starts, but that run
 * only records the listed games the first time (laneta-server's startup run only
 * filled an empty list); it never emails. Needs API_URL and INTERNAL_API_KEY.
 */
export function hotGameAlertsJob(deps: HotGameAlertsJobDeps = {}): CronJob {
  const env = deps.env ?? process.env;
  const emit = deps.emit ?? emitToAdmins;
  return {
    name: "hot-game-alerts",
    schedule: HOT_GAME_ALERTS_SCHEDULE,
    runOnStart: true,
    run: async ({ trigger }) => {
      const apiUrl = required(env, "API_URL");
      const apiKey = required(env, "INTERNAL_API_KEY");
      let answer: HotGamesAnswer;
      try {
        answer = await fetchHotGames({ apiUrl, apiKey, fetch: deps.fetch });
      } catch (error) {
        trackFeedFailed("hot-game-alerts", error); // PostHog system event: the feed is down for everyone
        throw error;
      }
      const { vendor, games } = answer;
      if (games.length === 0) trackTopEventsEmpty(vendor);
      const now = deps.now?.();
      const stats: HotGameAlertStats = await runHotGameAlerts({
        games,
        store: (deps.store ?? defaultStore)(vendor),
        now,
        send: deps.send,
        // PostHog email_skipped for users already emailed about these games.
        onSkipped: (userIds, reason) => trackEmailsSkipped(userIds, "hot_game_alert", reason),
        startup: trigger === "start",
      });
      // laneta-server told the admin dashboard after each successful run.
      emit("scheduler:completed", { scheduler: "topEvents", success: true, vendor, stats });
    },
  };
}
