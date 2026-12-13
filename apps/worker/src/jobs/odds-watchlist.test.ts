import type { OddsMovement, OddsNotification, OddsWatchlistDeps, OddsWatchlistStats } from "@laneta/core/odds-watchlist";
import cron from "node-cron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOddsEmailGate, memoryGateStore } from "./odds-email-gate";
import { fetchEventOdds, ODDS_WATCHLIST_SCHEDULE, OddsEventNotFoundError, oddsEmailSettings, oddsWatchlistJob, type OddsWatchlistJobDeps } from "./odds-watchlist";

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
  eventsChecked: 2,
  selectionsWatched: 4,
  notificationsSent: 1,
  emailsSent: 1,
  durationMs: 10,
  ...over,
});

const mv = (over: Partial<OddsMovement> = {}): OddsMovement => ({
  eventId: "e1",
  selectionName: "Home",
  eventName: "América v Chivas",
  previousOdds: 2,
  currentOdds: 2.4,
  change: 0.4,
  changePercent: 20,
  targetOdds: null,
  targetHit: false,
  ...over,
});
const user = { id: "u1", email: "ana@example.com" };
const notification: OddsNotification = { type: "odds_movement", title: "t", message: "m", data: mv() };

/** A stand-in for checkOddsWatchlist that hands the deps it was given to the test, then returns `result`. */
function fakeCheck(use: (deps: OddsWatchlistDeps) => Promise<void> = async () => {}, result: OddsWatchlistStats = stats()) {
  return vi.fn(async (deps: OddsWatchlistDeps) => {
    await use(deps);
    return result;
  });
}

/** Like checkOddsWatchlist: a failing event or email is logged and the run goes on. */
const swallow = (p: Promise<unknown>) => p.then(() => true, () => false);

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

describe("fetchEventOdds failures", () => {
  const options = { apiUrl: env.API_URL, apiKey: "internal-key", eventId: "e1", marketType: "MRES" };

  it("names the path and the reason when the API can't be reached", async () => {
    const refused = (async () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
    }) as unknown as typeof fetch;
    await expect(fetchEventOdds({ ...options, fetch: refused })).rejects.toThrow("GET /api/sports/event/e1/odds failed: fetch failed (ECONNREFUSED)");
  });

  it("reports a timeout while the body is being read as a timeout", async () => {
    const stalledBody = (async (_url: URL | string, init?: RequestInit) =>
      new Response(new ReadableStream({ start: (c) => init?.signal?.addEventListener("abort", () => c.error(init.signal?.reason)) }), { status: 200 })) as unknown as typeof fetch;
    await expect(fetchEventOdds({ ...options, fetch: stalledBody, timeoutMs: 20 })).rejects.toThrow("failed: no answer within 0.02 s");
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
  const job = (over: OddsWatchlistJobDeps = {}) => oddsWatchlistJob({ env, emit: vi.fn() as never, ...over });

  it("runs every 30 minutes (laneta-server's schedule), not on start, under the name odds-watchlist", () => {
    const j = oddsWatchlistJob({ env });
    expect(j.name).toBe("odds-watchlist");
    expect(j.schedule).toBe("*/30 * * * *");
    expect(ODDS_WATCHLIST_SCHEDULE).toBe(j.schedule);
    expect(cron.validate(j.schedule)).toBe(true);
    expect(j.runOnStart).toBeUndefined();
  });

  it("gives the check an odds fetcher bound to the API, and tells the admins what it did", async () => {
    const { fetch, calls } = fakeFetch(200, { success: true, data: {} });
    const check = fakeCheck(async (deps) => void (await deps.fetchOdds("77", "H2HT")));
    const emit = vi.fn();

    await job({ fetch, check, emit: emit as never }).run({ trigger: "schedule" });

    expect(calls[0]?.url.toString()).toBe("http://api.internal:8080/api/sports/event/77/odds?marketType=H2HT");
    expect(emit).toHaveBeenCalledExactlyOnceWith("watchlist:updated", {
      eventsChecked: 2,
      selectionsWatched: 4,
      notificationsSent: 1,
      duration: expect.stringMatching(/^\d+\.\d{2}s$/),
    });
  });

  it("notifies the user's room and tells the check whether they were online", async () => {
    const notifyUser = vi.fn();
    const answers: boolean[] = [];
    const check = fakeCheck(async (deps) => {
      answers.push((await deps.notify("user_on", notification)).websocket, (await deps.notify("user_off", notification)).websocket);
    });
    await job({ check, notifyUser, isOnline: async (clerkId) => clerkId === "user_on" }).run({ trigger: "schedule" });
    expect(answers).toEqual([true, false]);
    expect(notifyUser).toHaveBeenCalledWith("user_on", notification);
    expect(notifyUser).toHaveBeenCalledTimes(2);
  });

  it("a presence read that fails counts as online: the user is notified live and no email goes out", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const answers: boolean[] = [];
    const check = fakeCheck(async (deps) => {
      answers.push((await deps.notify("user_x", notification)).websocket);
    });
    await job({
      check,
      isOnline: async () => {
        throw new Error("Redis timed out");
      },
    }).run({ trigger: "schedule" });
    expect(answers).toEqual([true]);
  });

  it("emails an offline user at most once per interval; the moves held back go in the next email", async () => {
    const store = memoryGateStore();
    const sendOddsEmail = vi.fn(async () => {});
    const check = (moves: OddsMovement[]) => fakeCheck(async (deps) => void (await deps.sendEmail(user, moves)));
    const run = (moves: OddsMovement[]) =>
      job({ check: check(moves), sendOddsEmail, emailGate: (ms) => createOddsEmailGate(store, { minIntervalMs: ms }) }).run({ trigger: "schedule" });

    await run([mv()]);
    await run([mv({ previousOdds: 2.4, currentOdds: 2.8, change: 0.4, changePercent: 16.7 })]); // too soon: kept
    expect(sendOddsEmail).toHaveBeenCalledTimes(1);

    store.advance(3 * 60 * 60 * 1000);
    await run([mv({ previousOdds: 2.8, currentOdds: 3, change: 0.2, changePercent: 7.1 })]);
    expect(sendOddsEmail).toHaveBeenCalledTimes(2);
    expect(sendOddsEmail).toHaveBeenLastCalledWith(user, [expect.objectContaining({ previousOdds: 2.4, currentOdds: 3 })]);
  });

  it("an email that can't be queued is thrown to the check and doesn't use up the interval", async () => {
    const store = memoryGateStore();
    const emailGate = (ms: number) => createOddsEmailGate(store, { minIntervalMs: ms });
    const failing = vi.fn(async () => {
      throw new Error("queue down");
    });
    let sent = true;
    await job({ check: fakeCheck(async (deps) => void (sent = await swallow(deps.sendEmail(user, [mv()])))), sendOddsEmail: failing, emailGate }).run({ trigger: "schedule" });
    expect(sent).toBe(false);

    const working = vi.fn(async () => {});
    await job({ check: fakeCheck(async (deps) => void (await deps.sendEmail(user, [mv()]))), sendOddsEmail: working, emailGate }).run({ trigger: "schedule" });
    expect(working).toHaveBeenCalledTimes(1);
  });

  it("uses the email settings from the env: the interval, and no email at all when off", async () => {
    const emailGate = vi.fn((ms: number) => createOddsEmailGate(memoryGateStore(), { minIntervalMs: ms }));
    const sendOddsEmail = vi.fn(async () => {});
    const check = fakeCheck(async (deps) => void (await deps.sendEmail(user, [mv()])));

    await job({ env: { ...env, ODDS_EMAIL_MIN_HOURS: "6" }, check, emailGate, sendOddsEmail }).run({ trigger: "schedule" });
    expect(emailGate).toHaveBeenCalledWith(6 * 60 * 60 * 1000);
    expect(sendOddsEmail).toHaveBeenCalledTimes(1);

    emailGate.mockClear();
    sendOddsEmail.mockClear();
    await job({ env: { ...env, ODDS_MOVEMENT_EMAILS: "off" }, check, emailGate, sendOddsEmail }).run({ trigger: "schedule" });
    expect(emailGate).not.toHaveBeenCalled();
    expect(sendOddsEmail).not.toHaveBeenCalled();
  });

  it("a wrong email setting fails the run loudly, before anything is checked", async () => {
    const check = fakeCheck();
    await expect(job({ env: { ...env, ODDS_MOVEMENT_EMAILS: "of" }, check }).run({ trigger: "schedule" })).rejects.toThrow("ODDS_MOVEMENT_EMAILS");
    await expect(job({ env: { ...env, ODDS_EMAIL_MIN_HOURS: "x" }, check }).run({ trigger: "schedule" })).rejects.toThrow("ODDS_EMAIL_MIN_HOURS");
    expect(check).not.toHaveBeenCalled();
  });

  it("tells the admins nothing when nothing is watched", async () => {
    const emit = vi.fn();
    await job({ check: fakeCheck(undefined, stats({ selectionsWatched: 0, eventsChecked: 0, notificationsSent: 0 })), emit: emit as never }).run({ trigger: "schedule" });
    expect(emit).not.toHaveBeenCalled();
  });

  it("a run where every event failed throws, so /health shows it, after telling the admins", async () => {
    const { fetch } = fakeFetch(503, { success: false, error: "Sports service is not configured" });
    const emit = vi.fn();
    const check = fakeCheck(async (deps) => void (await Promise.all([swallow(deps.fetchOdds("1", "MRES")), swallow(deps.fetchOdds("2", "MRES"))])));

    await expect(job({ fetch, check, emit: emit as never }).run({ trigger: "schedule" })).rejects.toThrow(
      "odds fetch failed for all 2 events that could be checked: GET /api/sports/event/1/odds answered 503: Sports service is not configured",
    );
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("events the API no longer knows (404) aren't failures; some failed events don't fail the run", async () => {
    const gone = fakeFetch(404, { success: false, error: "Event not found" });
    const check = fakeCheck(async (deps) => void (await Promise.all([swallow(deps.fetchOdds("1", "MRES")), swallow(deps.fetchOdds("2", "MRES"))])));
    await expect(job({ fetch: gone.fetch, check }).run({ trigger: "schedule" })).resolves.toBeUndefined();

    let call = 0;
    const mixed = vi.fn(async () => (call++ === 0 ? new Response("{}", { status: 500 }) : new Response(JSON.stringify({ success: true }), { status: 200 })));
    await expect(job({ fetch: mixed as unknown as typeof fetch, check }).run({ trigger: "schedule" })).resolves.toBeUndefined();
  });

  it.each([
    [{ INTERNAL_API_KEY: "k" }, "API_URL is not set"],
    [{ API_URL: "http://api.internal:8080" }, "INTERNAL_API_KEY is not set"],
    [{ API_URL: "  ", INTERNAL_API_KEY: "k" }, "API_URL is not set"],
  ])("fails loudly without its settings: %j", async (settings, message) => {
    const check = fakeCheck();
    await expect(oddsWatchlistJob({ env: settings, check }).run({ trigger: "schedule" })).rejects.toThrow(message);
    expect(check).not.toHaveBeenCalled();
  });
});
