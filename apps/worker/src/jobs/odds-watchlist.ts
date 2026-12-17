import { describeFetchError } from "./hot-game-alerts";
import { enqueueEmail } from "@laneta/core/email-queue";
import {
  checkOddsWatchlist,
  sendOddsMovementEmail,
  type OddsMovement,
  type OddsMovementRecipient,
  type OddsNotification,
  type OddsWatchlistStats,
} from "@laneta/core/odds-watchlist";
import { emitToAdmins, emitToUser, isUserOnlineOrThrow } from "@laneta/core/realtime";
import type { CronJob } from "./cron";
import { DEFAULT_EMAIL_MIN_INTERVAL_MS, defaultOddsEmailGate, type OddsEmailGate } from "./odds-email-gate";
import { trackFeedFailed, trackOddsEmail, trackOddsNotification } from "../analytics";

// The odds watchlist, laneta-server services/scheduler/oddsWatchlistScheduler.js: every 30 minutes
// it reads the watched selections, fetches their current odds, and tells users when a price moved
// or reached their target. The check itself is checkOddsWatchlist (@laneta/core/odds-watchlist);
// this job supplies what it needs from the worker:
// - the odds, from our own API (GET /api/sports/event/:id/odds, which caches each answer for 180 s);
// - the live notification (socket event to the user's room) and whether the user is online (Redis presence);
// - the offline email (sendOddsMovementEmail on the email queue), at most one per user per interval,
//   the moves of the runs in between combined into the next one (odds-email-gate.ts), and an off switch;
// - a run where every event failed (other than a 404: the event is gone) fails the job, so /health shows it.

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

/** The sports API answered 404: the event is no longer in the feed (finished or removed). Not an outage. */
export class OddsEventNotFoundError extends Error {
  constructor(eventId: string) {
    super(`Event ${eventId} not found`);
    this.name = "OddsEventNotFoundError";
  }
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

  const timeoutMs = options.timeoutMs ?? ODDS_FETCH_TIMEOUT_MS;
  let response: Response;
  let body: Record<string, unknown> | null;
  try {
    response = await doFetch(url, {
      headers: { "x-api-key": options.apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    body = (await response.json().catch((error: unknown) => {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw error;
      return null;
    })) as Record<string, unknown> | null;
  } catch (error) {
    throw new Error(`GET ${url.pathname} failed: ${describeFetchError(error, timeoutMs)}`);
  }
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
  check?: typeof checkOddsWatchlist;
  emit?: typeof emitToAdmins;
  isOnline?: (clerkId: string) => Promise<boolean>;
  notifyUser?: (clerkId: string, notification: OddsNotification) => void;
  /** Queues one user's email. Default: sendOddsMovementEmail on the email queue. */
  sendOddsEmail?: (user: OddsMovementRecipient, movements: OddsMovement[]) => Promise<unknown>;
  /** The per-user email limit for an interval. Default: Redis when REDIS_URL is set, else this process. */
  emailGate?: (minIntervalMs: number) => OddsEmailGate;
  /** PostHog events for notifications and email decisions (default: ../analytics). */
  analytics?: {
    notification: (clerkId: string, notification: OddsNotification) => void;
    email: (userId: string, movements: OddsMovement[], outcome: "sent" | "throttled" | "netted_out" | "emails_off" | "send_failed") => void;
    feedFailed: (eventId: string, error: unknown) => void;
  };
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

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The `odds-watchlist` cron job. Doesn't run when the worker starts (neither did
 * laneta-server's). Needs API_URL and INTERNAL_API_KEY. A run where every event failed
 * throws, so /health shows it; single failed events are only logged.
 */
export function oddsWatchlistJob(deps: OddsWatchlistJobDeps = {}): CronJob {
  const env = deps.env ?? process.env;
  const check = deps.check ?? checkOddsWatchlist;
  const emit = deps.emit ?? emitToAdmins;
  const readOnline = deps.isOnline ?? isUserOnlineOrThrow;
  // A presence read that fails (Redis blip) counts as online: the socket notification still goes
  // out, and no email is sent (and the user's 3-hour email window isn't spent) on a guess.
  const isOnline = async (clerkId: string): Promise<boolean> => {
    try {
      return await readOnline(clerkId);
    } catch (error) {
      console.warn(`[odds-watchlist] presence read failed for ${clerkId}, treating as online: ${errorText(error)}`);
      return true;
    }
  };
  const notifyUser = deps.notifyUser ?? ((clerkId, notification) => emitToUser(clerkId, "notification", { ...notification }));
  const sendOddsEmail = deps.sendOddsEmail ?? ((user, movements) => sendOddsMovementEmail(user, movements, { enqueue: (job) => enqueueEmail(job) }));
  const emailGate = deps.emailGate ?? defaultOddsEmailGate;
  const track = deps.analytics ?? {
    notification: trackOddsNotification,
    email: trackOddsEmail,
    feedFailed: (eventId: string, error: unknown) => trackFeedFailed("odds-watchlist", error, eventId),
  };
  return {
    name: "odds-watchlist",
    schedule: ODDS_WATCHLIST_SCHEDULE,
    run: async () => {
      const apiUrl = required(env, "API_URL");
      const apiKey = required(env, "INTERNAL_API_KEY");
      const settings = oddsEmailSettings(env);
      const gate = settings.emailsEnabled ? emailGate(settings.emailMinIntervalMs) : null;
      const events = { failed: 0, gone: 0, firstError: null as string | null };
      const emails = { sent: 0, throttled: 0, skipped: 0, failed: 0 };
      const started = Date.now();

      const stats: OddsWatchlistStats = await check({
        fetchOdds: async (eventId, marketType) => {
          try {
            return await fetchEventOdds({ apiUrl, apiKey, eventId, marketType, fetch: deps.fetch });
          } catch (error) {
            if (error instanceof OddsEventNotFoundError) events.gone++;
            else {
              events.failed++;
              events.firstError ??= errorText(error);
              track.feedFailed(eventId, error); // PostHog system event odds_feed_failed
            }
            throw error;
          }
        },
        notify: async (clerkId, notification) => {
          const online = await isOnline(clerkId);
          notifyUser(clerkId, notification);
          track.notification(clerkId, notification);
          return { websocket: online };
        },
        // One email per offline user per run (checkOddsWatchlist combines their moves), held to the
        // per-user limit. A throw is logged by the check, which goes on with the other users.
        sendEmail: async (user, movements) => {
          if (!gate) {
            emails.skipped++;
            track.email(user.id, movements, "emails_off");
            return;
          }
          let toSend: OddsMovement[] | null;
          try {
            toSend = await gate.admit(user.id, movements);
          } catch (error) {
            emails.failed++;
            throw error;
          }
          if (toSend === null) {
            emails.throttled++; // emailed too recently: the moves are kept for the next email
            track.email(user.id, movements, "throttled");
            return;
          }
          if (toSend.length === 0) {
            emails.skipped++; // the moves netted out small
            track.email(user.id, movements, "netted_out");
            return;
          }
          try {
            await sendOddsEmail(user, toSend);
            emails.sent++;
            track.email(user.id, toSend, "sent");
          } catch (error) {
            emails.failed++;
            track.email(user.id, toSend, "send_failed");
            // Not emailed: don't count this as their email for the interval, and keep the moves.
            await gate.release(user.id, toSend).catch(() => {});
            throw error;
          }
        },
      });
      console.info(
        `[odds-watchlist] emails: ${emails.sent} sent, ${emails.throttled} held back by the limit, ${emails.skipped} skipped, ${emails.failed} failed` +
          (events.gone > 0 ? `; ${events.gone} events no longer in the feed` : ""),
      );

      // laneta-server told the admin dashboard after each run that had something to check.
      if (stats.selectionsWatched > 0) {
        emit("watchlist:updated", {
          eventsChecked: stats.eventsChecked,
          selectionsWatched: stats.selectionsWatched,
          notificationsSent: stats.notificationsSent,
          duration: `${((Date.now() - started) / 1000).toFixed(2)}s`,
        });
      }
      if (events.failed > 0 && events.failed + events.gone === stats.eventsChecked) {
        throw new Error(`odds fetch failed for all ${events.failed} events that could be checked: ${events.firstError}`);
      }
    },
  };
}
