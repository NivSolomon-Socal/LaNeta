import { memoryAlertedGamesStore, type HotGame, type HotGameAlertResult } from "@laneta/core/hot-games";
import cron from "node-cron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchHotGames, HOT_GAME_ALERTS_SCHEDULE, hotGameAlertsJob } from "./hot-game-alerts";

const env = { API_URL: "http://api.internal:8080", INTERNAL_API_KEY: "internal-key" };
const now = new Date("2026-12-09T15:00:00Z");

const rawGame = (id: string | number, over: Record<string, unknown> = {}) => ({
  id,
  name: `Game ${id}`,
  start_time: "2026-12-14T20:00:00Z",
  sport: "football",
  league: "Liga MX",
  league_key: "liga_mx",
  region: null,
  rank: 1,
  excitement_score: 80,
  reason: "Derby",
  selected_at: "2026-12-07T00:00:05Z",
  odds_available: false,
  markets: [],
  ...over,
});

function fakeFetch(status: number, body: unknown) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fn = vi.fn(async (url: URL | string, init?: RequestInit) => {
    calls.push({ url: new URL(String(url)), init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const topEvents = (hotGames: unknown[], vendor = "vendor-a") => ({ success: true, vendor, events: [], hotGames, hotGamesCount: hotGames.length });

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchHotGames", () => {
  it("asks our API for 7 days without odds, with the internal key", async () => {
    const { fetch, calls } = fakeFetch(200, topEvents([rawGame("1")]));
    const answer = await fetchHotGames({ apiUrl: env.API_URL, apiKey: env.INTERNAL_API_KEY, fetch });
    expect(calls[0]?.url.toString()).toBe("http://api.internal:8080/api/top-events?days=7&odds=false");
    expect(new Headers(calls[0]?.init?.headers).get("x-api-key")).toBe("internal-key");
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
    expect(answer).toEqual({
      vendor: "vendor-a",
      games: [
        { id: "1", name: "Game 1", start_time: "2026-12-14T20:00:00Z", league: "Liga MX", excitement_score: 80, reason: "Derby", recommended_bet: null, bet_reasoning: null },
      ],
    });
  });

  it("keeps only usable games: numeric ids become strings, games without id, name or start are dropped", async () => {
    const { fetch } = fakeFetch(200, topEvents([rawGame(7), rawGame(""), rawGame("2", { name: null }), rawGame("3", { start_time: "" }), null, "x", rawGame("4", { excitement_score: "n/a" })]));
    const { games } = await fetchHotGames({ apiUrl: env.API_URL, apiKey: "k", fetch });
    expect(games.map((g) => g.id)).toEqual(["7", "4"]);
    expect(games[1]?.excitement_score).toBeNull();
  });

  it("uses 'default' when the answer names no vendor", async () => {
    const { fetch } = fakeFetch(200, { success: true, hotGames: [] });
    expect((await fetchHotGames({ apiUrl: env.API_URL, apiKey: "k", fetch })).vendor).toBe("default");
  });

  it("throws with the API's error on a non-2xx answer", async () => {
    const { fetch } = fakeFetch(503, { success: false, error: "Sports service is not configured" });
    await expect(fetchHotGames({ apiUrl: env.API_URL, apiKey: "k", fetch })).rejects.toThrow("GET http://api.internal:8080/api/top-events answered 503: Sports service is not configured");
  });

  it("names the URL and the reason when the API can't be reached", async () => {
    const refused = (async () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:4999"), { code: "ECONNREFUSED" }) });
    }) as unknown as typeof fetch;
    await expect(fetchHotGames({ apiUrl: env.API_URL, apiKey: "k", fetch: refused })).rejects.toThrow(
      "GET http://api.internal:8080/api/top-events failed: fetch failed (ECONNREFUSED)",
    );
    const noCause = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(fetchHotGames({ apiUrl: env.API_URL, apiKey: "k", fetch: noCause })).rejects.toThrow("/api/top-events failed: fetch failed");
  });

  it("reports a timeout in seconds, and never puts the key in the message", async () => {
    const slow = ((_url: URL | string, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch;
    const error = await fetchHotGames({ apiUrl: env.API_URL, apiKey: "secret-key", fetch: slow, timeoutMs: 20 }).catch((e: Error) => e);
    expect(String(error)).toContain("failed: no answer within 0.02 s");
    expect(String(error)).not.toContain("secret-key");
  });

  it("reports a timeout while the body is being read as a timeout, not as a bad answer", async () => {
    const stalledBody = (async (_url: URL | string, init?: RequestInit) => {
      const body = new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
        },
      });
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    const error = await fetchHotGames({ apiUrl: env.API_URL, apiKey: "k", fetch: stalledBody, timeoutMs: 20 }).catch((e: Error) => e);
    expect(String(error)).toContain("/api/top-events failed: no answer within 0.02 s");
  });

  it("throws when the answer has no hotGames list or isn't JSON", async () => {
    await expect(fetchHotGames({ apiUrl: env.API_URL, apiKey: "k", fetch: fakeFetch(200, { success: true }).fetch })).rejects.toThrow("http://api.internal:8080/api/top-events answered without a hotGames list");
    await expect(fetchHotGames({ apiUrl: env.API_URL, apiKey: "k", fetch: fakeFetch(200, "<html>").fetch })).rejects.toThrow("http://api.internal:8080/api/top-events answered without a hotGames list");
  });
});

describe("hotGameAlertsJob", () => {
  function setup(hotGames: unknown[], seeded = true) {
    const stores = new Map<string, ReturnType<typeof memoryAlertedGamesStore>>();
    const store = (vendor: string) => {
      if (!stores.has(vendor)) stores.set(vendor, memoryAlertedGamesStore());
      return stores.get(vendor)!;
    };
    if (seeded) void store("vendor-a").markSeeded();
    const sent: HotGame[][] = [];
    const send = vi.fn(async (games: HotGame[]): Promise<HotGameAlertResult> => {
      sent.push(games);
      return { recipients: 5, batches: 1, emailLogIds: [] };
    });
    const emit = vi.fn();
    const { fetch, calls } = fakeFetch(200, topEvents(hotGames));
    const job = hotGameAlertsJob({ env, fetch, store, send, emit, now: () => now });
    return { job, stores, sent, send, emit, calls };
  }

  it("runs on laneta-server's schedule (Monday and Thursday 09:00) and at startup", () => {
    const { job } = setup([]);
    expect(job).toMatchObject({ name: "hot-game-alerts", schedule: "0 9 * * 1,4", runOnStart: true });
    expect(cron.validate(HOT_GAME_ALERTS_SCHEDULE)).toBe(true);
    expect(job.timezone).toBeUndefined(); // the runner's default, America/Mexico_City
  });

  it("a scheduled run emails the new games and tells the admin room", async () => {
    const { job, sent, emit, stores } = setup([rawGame("1"), rawGame("2", { start_time: "2026-12-10T20:00:00Z" })]);
    await job.run({ trigger: "schedule" });
    expect(sent.map((games) => games.map((g) => g.id))).toEqual([["1"]]);
    expect(await stores.get("vendor-a")!.alertedIds()).toEqual(new Set(["1"]));
    expect(emit).toHaveBeenCalledWith("scheduler:completed", {
      scheduler: "topEvents",
      success: true,
      vendor: "vendor-a",
      stats: { listed: 2, mode: "alerted", alerted: 1, alertedIds: ["1"], recipients: 5, batches: 1 },
    });
  });

  it("the startup run never emails: it seeds the first time, then does nothing", async () => {
    const first = setup([rawGame("1")], false);
    await first.job.run({ trigger: "start" });
    expect(first.send).not.toHaveBeenCalled();
    expect(await first.stores.get("vendor-a")!.alertedIds()).toEqual(new Set(["1"]));

    const later = setup([rawGame("1")], true);
    await later.job.run({ trigger: "start" });
    expect(later.send).not.toHaveBeenCalled();
    expect(later.emit.mock.calls[0]?.[1]).toMatchObject({ stats: { mode: "skipped" } });
  });

  it("a scheduled run with nothing recorded yet alerts (the startup run failed or never ran)", async () => {
    const { job, sent, stores } = setup([rawGame("1")], false);
    await job.run({ trigger: "schedule" });
    expect(sent.map((games) => games.map((g) => g.id))).toEqual([["1"]]);
    expect(await stores.get("vendor-a")!.isSeeded()).toBe(true);
  });

  it("a manual run alerts like a scheduled one", async () => {
    const { job, sent } = setup([rawGame("9")]);
    await job.run({ trigger: "manual" });
    expect(sent).toHaveLength(1);
  });

  it("fails the run (and tells nobody) when the API or its settings are missing", async () => {
    const emit = vi.fn();
    await expect(hotGameAlertsJob({ env: { INTERNAL_API_KEY: "k" }, emit }).run({ trigger: "schedule" })).rejects.toThrow("API_URL is not set");
    await expect(hotGameAlertsJob({ env: { API_URL: env.API_URL }, emit }).run({ trigger: "schedule" })).rejects.toThrow("INTERNAL_API_KEY is not set");
    const { fetch } = fakeFetch(502, { success: false, error: "Sports service rejected our API key" });
    await expect(hotGameAlertsJob({ env, fetch, emit, store: () => memoryAlertedGamesStore() }).run({ trigger: "schedule" })).rejects.toThrow("502");
    expect(emit).not.toHaveBeenCalled();
  });
});
