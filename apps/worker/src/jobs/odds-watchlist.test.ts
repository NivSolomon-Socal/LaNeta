import { OddsEventNotFoundError, type OddsWatchlistStats } from "@laneta/core/odds-watchlist";
import cron from "node-cron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchEventOdds, ODDS_WATCHLIST_SCHEDULE, oddsEmailSettings, oddsWatchlistJob } from "./odds-watchlist";

const env = { API_URL: "http://api.internal:8080", INTERNAL_API_KEY: "internal-key" };

function fakeFetch(status: number, body: unknown) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fn = vi.fn(async (url: URL | string, init?: RequestInit) => {
    calls.push({ url: new URL(String(url)), init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const stats = (over: Partial<OddsWatchlistStats> = {}): OddsWatchlistStats => ({
  selectionsWatched: 4,
  eventsChecked: 2,
  eventsFailed: 0,
  eventsGone: 0,
  firstError: null,
  allFailed: false,
  notificationsSent: 1,
  usersEmailed: 1,
  emailsFailed: 0,
  emailsThrottled: 0,
  emailsSkipped: 0,
  snapshotsDeleted: 0,
  itemsExpired: 0,
  ...over,
});

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchEventOdds", () => {
  const options = { apiUrl: env.API_URL, apiKey: env.INTERNAL_API_KEY, eventId: "34406241", marketType: "MRES" };

  it("asks our API for the event's odds of one market type, with the internal key", async () => {
    const answer = { success: true, data: { Sport: { SBClass: [] } } };
    const { fetch, calls } = fakeFetch(200, answer);

    expect(await fetchEventOdds({ ...options, fetch })).toEqual(answer);

    expect(calls[0]?.url.toString()).toBe("http://api.internal:8080/api/sports/event/34406241/odds?marketType=MRES");
    expect(new Headers(calls[0]?.init?.headers).get("x-api-key")).toBe("internal-key");
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("encodes event ids that aren't plain numbers", async () => {
    const { fetch, calls } = fakeFetch(200, { success: true });
    await fetchEventOdds({ ...options, eventId: "a/b c?d", fetch });
    expect(calls[0]?.url.pathname).toBe("/api/sports/event/a%2Fb%20c%3Fd/odds");
  });

  it("a 404 means the event is gone, not that the API is down", async () => {
    const { fetch } = fakeFetch(404, { success: false, error: "Event not found" });
    await expect(fetchEventOdds({ ...options, fetch })).rejects.toBeInstanceOf(OddsEventNotFoundError);
  });

  it.each([
    [503, { success: false, error: "Sports service is not configured" }, "answered 503: Sports service is not configured"],
    [429, { success: false, error: "Too many requests" }, "answered 429: Too many requests"],
    [500, "not json", "answered 500"],
    [200, { success: false }, "without success: true"],
    [200, "not json", "without success: true"],
  ])("fails on %s with a message for /health", async (status, body, message) => {
    const { fetch } = fakeFetch(status, body);
    await expect(fetchEventOdds({ ...options, fetch })).rejects.toThrow(message);
  });
});

describe("oddsEmailSettings", () => {
  const HOUR = 60 * 60 * 1000;

  it("by default the emails are on, at most one per user every 3 hours", () => {
    expect(oddsEmailSettings({})).toEqual({ emailsEnabled: true, emailMinIntervalMs: 3 * HOUR });
    expect(oddsEmailSettings({ ODDS_MOVEMENT_EMAILS: "  ", ODDS_EMAIL_MIN_HOURS: "" })).toEqual({ emailsEnabled: true, emailMinIntervalMs: 3 * HOUR });
  });

  it.each([["off"], ["OFF"], ["false"], ["0"], ["no"], [" off "]])("ODDS_MOVEMENT_EMAILS=%j turns the emails off", (value) => {
    expect(oddsEmailSettings({ ODDS_MOVEMENT_EMAILS: value }).emailsEnabled).toBe(false);
  });

  it.each([["on"], ["ON"], ["true"], ["1"], ["yes"]])("ODDS_MOVEMENT_EMAILS=%j keeps them on", (value) => {
    expect(oddsEmailSettings({ ODDS_MOVEMENT_EMAILS: value }).emailsEnabled).toBe(true);
  });

  it("ODDS_EMAIL_MIN_HOURS sets the interval, decimals allowed", () => {
    expect(oddsEmailSettings({ ODDS_EMAIL_MIN_HOURS: "6" }).emailMinIntervalMs).toBe(6 * HOUR);
    expect(oddsEmailSettings({ ODDS_EMAIL_MIN_HOURS: "0.5" }).emailMinIntervalMs).toBe(0.5 * HOUR);
    expect(oddsEmailSettings({ ODDS_EMAIL_MIN_HOURS: " 24 " }).emailMinIntervalMs).toBe(24 * HOUR);
  });

  it.each([["of"], ["disabled"], ["2"], ["maybe"]])("a typo like ODDS_MOVEMENT_EMAILS=%j is an error, not a silent default", (value) => {
    expect(() => oddsEmailSettings({ ODDS_MOVEMENT_EMAILS: value })).toThrow("ODDS_MOVEMENT_EMAILS must be on or off");
  });

  it.each([["0"], ["-3"], ["abc"], ["3h"], ["Infinity"]])("ODDS_EMAIL_MIN_HOURS=%j is an error", (value) => {
    expect(() => oddsEmailSettings({ ODDS_EMAIL_MIN_HOURS: value })).toThrow("ODDS_EMAIL_MIN_HOURS must be a number of hours above 0");
  });
});

describe("oddsWatchlistJob", () => {
  it("runs every 30 minutes (laneta-server's schedule), not on start, under the name odds-watchlist", () => {
    const job = oddsWatchlistJob({ env });
    expect(job.name).toBe("odds-watchlist");
    expect(job.schedule).toBe("*/30 * * * *");
    expect(ODDS_WATCHLIST_SCHEDULE).toBe(job.schedule);
    expect(cron.validate(job.schedule)).toBe(true);
    expect(job.runOnStart).toBeUndefined();
  });

  it("gives the run an odds fetcher bound to the API, and tells the admins what it did", async () => {
    const { fetch, calls } = fakeFetch(200, { success: true, data: {} });
    const run = vi.fn(async (options: { fetchOdds: (eventId: string, marketType: string) => Promise<unknown> }) => {
      await options.fetchOdds("77", "H2HT");
      return stats();
    });
    const emit = vi.fn();

    await oddsWatchlistJob({ env, fetch, run: run as never, emit: emit as never }).run({ trigger: "schedule" });

    expect(calls[0]?.url.toString()).toBe("http://api.internal:8080/api/sports/event/77/odds?marketType=H2HT");
    expect(emit).toHaveBeenCalledExactlyOnceWith("watchlist:updated", {
      eventsChecked: 2,
      selectionsWatched: 4,
      notificationsSent: 1,
      duration: expect.stringMatching(/^\d+\.\d{2}s$/),
    });
  });

  it("gives the run the email settings from the env", async () => {
    const run = vi.fn(async (_options: unknown) => stats());
    await oddsWatchlistJob({ env: { ...env, ODDS_MOVEMENT_EMAILS: "off", ODDS_EMAIL_MIN_HOURS: "6" }, run: run as never, emit: vi.fn() as never }).run({ trigger: "schedule" });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ emailsEnabled: false, emailMinIntervalMs: 6 * 60 * 60 * 1000 }));

    run.mockClear();
    await oddsWatchlistJob({ env, run: run as never, emit: vi.fn() as never }).run({ trigger: "schedule" });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ emailsEnabled: true, emailMinIntervalMs: 3 * 60 * 60 * 1000 }));
  });

  it("a wrong email setting fails the run loudly, before anything is fetched", async () => {
    const run = vi.fn(async () => stats());
    await expect(oddsWatchlistJob({ env: { ...env, ODDS_MOVEMENT_EMAILS: "of" }, run: run as never }).run({ trigger: "schedule" })).rejects.toThrow("ODDS_MOVEMENT_EMAILS");
    await expect(oddsWatchlistJob({ env: { ...env, ODDS_EMAIL_MIN_HOURS: "x" }, run: run as never }).run({ trigger: "schedule" })).rejects.toThrow("ODDS_EMAIL_MIN_HOURS");
    expect(run).not.toHaveBeenCalled();
  });

  it("tells the admins nothing when nothing is watched", async () => {
    const emit = vi.fn();
    await oddsWatchlistJob({ env, run: (async () => stats({ selectionsWatched: 0, eventsChecked: 0, notificationsSent: 0 })) as never, emit: emit as never }).run({ trigger: "schedule" });
    expect(emit).not.toHaveBeenCalled();
  });

  it("a run where every event failed throws, so /health shows it, after telling the admins", async () => {
    const emit = vi.fn();
    const job = oddsWatchlistJob({ env, run: (async () => stats({ eventsFailed: 2, allFailed: true, firstError: "fetch failed" })) as never, emit: emit as never });

    await expect(job.run({ trigger: "schedule" })).rejects.toThrow("odds fetch failed for all 2 events that could be checked: fetch failed");
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("some failed events don't fail the run", async () => {
    const job = oddsWatchlistJob({ env, run: (async () => stats({ eventsFailed: 1 })) as never, emit: vi.fn() as never });
    await expect(job.run({ trigger: "schedule" })).resolves.toBeUndefined();
  });

  it.each([
    [{ INTERNAL_API_KEY: "k" }, "API_URL is not set"],
    [{ API_URL: "http://api.internal:8080" }, "INTERNAL_API_KEY is not set"],
    [{ API_URL: "  ", INTERNAL_API_KEY: "k" }, "API_URL is not set"],
  ])("fails loudly without its settings: %j", async (settings, message) => {
    const run = vi.fn(async () => stats());
    await expect(oddsWatchlistJob({ env: settings, run: run as never }).run({ trigger: "schedule" })).rejects.toThrow(message);
    expect(run).not.toHaveBeenCalled();
  });
});
