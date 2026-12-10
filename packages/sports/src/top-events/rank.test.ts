import { describe, expect, it, vi } from "vitest";
import type { UpcomingEvent } from "./extract";
import { createChatCompleter, rankHotGames } from "./rank";

const event = (id: string, extra: Partial<UpcomingEvent> = {}): UpcomingEvent => ({
  sport_code: "FOOT", name: `Game ${id}`, start_time: "2026-12-13T20:00:00Z", event_id: id, sb_type_id: "1", priority: 1, league_name: "Liga MX", is_womens: false, ...extra,
});
const events = [event("1"), event("2"), event("3", { sport_code: "BASK", league_name: "NBA" })];
const pick = (id: string, rank: number) => ({ event_name: `Game ${id}`, event_id: id, event_start_time: "x", rank, excitement_score: 90 - rank, reason: "r", recommended_bet: "Home", bet_reasoning: "b" });
const FALLBACK = "AI analysis unavailable - showing upcoming matches";

describe("rankHotGames", () => {
  it("takes the model's picks and adds the sport and league of the event each id matches", async () => {
    const complete = vi.fn(async () => JSON.stringify([pick("3", 1), pick("1", 2)]));
    const out = await rankHotGames(events, complete);
    expect(out.map((g) => [g.event_id, g.sport_code, g.league_name])).toEqual([["3", "BASK", "NBA"], ["1", "FOOT", "Liga MX"]]);
    expect(out[0]).toMatchObject({ rank: 1, recommended_bet: "Home" });
  });

  it("the prompt lists every event with its priority, gender and league, and asks for `max`", async () => {
    const complete = vi.fn(async () => "[]");
    await rankHotGames([event("1", { is_womens: true })], complete, 7);
    const [system, user] = (complete.mock.calls[0] as unknown as [{ role: string; content: string }[]])[0]!;
    expect(system!.role).toBe("system");
    expect(system!.content).toContain("7 MOST COMPELLING");
    expect(user!.content).toContain(`1. "Game 1" (ID: 1, Date: 2026-12-13T20:00:00Z, Priority: 1, ⚠️ WOMEN'S Game, League: Liga MX)`);
    expect(user!.content).toContain("select only the TOP 7");
  });

  it("accepts an answer wrapped in a markdown code block", async () => {
    const out = await rankHotGames(events, async () => "```json\n" + JSON.stringify([pick("2", 1)]) + "\n```");
    expect(out.map((g) => g.event_id)).toEqual(["2"]);
  });

  it("an id the model made up gets sport_code 'unknown'", async () => {
    const [game] = await rankHotGames(events, async () => JSON.stringify([pick("999", 1)]));
    expect(game).toMatchObject({ sport_code: "unknown", league_name: undefined });
  });

  it.each([
    ["not JSON", async () => "Sorry, I can't"],
    ["an empty list", async () => "[]"],
    ["an object", async () => "{}"],
    ["a failing call", async () => { throw new Error("429"); }],
  ])("falls back to the first events in order when the model answers %s", async (_name, complete) => {
    const onError = vi.fn();
    const out = await rankHotGames(events, complete, 2, onError);
    expect(out.map((g) => [g.event_id, g.rank, g.excitement_score, g.reason])).toEqual([["1", 1, 50, FALLBACK], ["2", 2, 50, FALLBACK]]);
  });

  it("no events, no call", async () => {
    const complete = vi.fn();
    expect(await rankHotGames([], complete)).toEqual([]);
    expect(complete).not.toHaveBeenCalled();
  });
});

describe("createChatCompleter", () => {
  it("posts the messages with the key and laneta-server's model settings and returns the text", async () => {
    const fetch = vi.fn(async () => Response.json({ choices: [{ message: { content: "hello" } }] }));
    const complete = createChatCompleter({ apiKey: "k", fetch: fetch as unknown as typeof globalThis.fetch });
    expect(await complete([{ role: "user", content: "hi" }])).toBe("hello");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer k");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "sonar-pro", temperature: 0.2, max_tokens: 2500, messages: [{ role: "user", content: "hi" }] });
  });
  it("throws on an error status or an answer without text", async () => {
    const make = (res: () => Response) => createChatCompleter({ apiKey: "k", fetch: (async () => res()) as typeof globalThis.fetch, sleep: async () => {} });
    await expect(make(() => new Response("no", { status: 429 }))([])).rejects.toThrow("429");
    await expect(make(() => Response.json({ choices: [] }))([])).rejects.toThrow("without content");
  });

  describe("retries", () => {
    const ok = () => Response.json({ choices: [{ message: { content: "done" } }] });
    const run = (answers: (() => Response | Promise<Response>)[], extra: Partial<Parameters<typeof createChatCompleter>[0]> = {}) => {
      const fetch = vi.fn(async () => answers[Math.min(fetch.mock.calls.length - 1, answers.length - 1)]!());
      const sleeps: number[] = [];
      const complete = createChatCompleter({ apiKey: "k", fetch: fetch as unknown as typeof globalThis.fetch, sleep: async (ms) => void sleeps.push(ms), random: () => 0.5, ...extra });
      return { complete, fetch, sleeps };
    };

    it("tries again once after a 429 or a 5xx and returns the second answer", async () => {
      for (const status of [429, 500, 503]) {
        const { complete, fetch, sleeps } = run([() => new Response("busy", { status }), ok]);
        expect(await complete([])).toBe("done");
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(sleeps).toEqual([1000]);
      }
    });

    it("tries again after a network error", async () => {
      const { complete, fetch } = run([() => { throw new TypeError("fetch failed"); }, ok]);
      expect(await complete([])).toBe("done");
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("gives up after the configured retries and throws the last error", async () => {
      const { complete, fetch } = run([() => new Response("busy", { status: 429 })]);
      await expect(complete([])).rejects.toThrow("429");
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("does not retry a timeout, a 400 or a 401", async () => {
      const timeout = run([() => { throw new DOMException("timed out", "TimeoutError"); }]);
      await expect(timeout.complete([])).rejects.toThrow("timed out");
      expect(timeout.fetch).toHaveBeenCalledTimes(1);
      for (const status of [400, 401]) {
        const { complete, fetch } = run([() => new Response("no", { status })]);
        await expect(complete([])).rejects.toThrow(String(status));
        expect(fetch).toHaveBeenCalledTimes(1);
      }
    });

    it("waits for Retry-After, and gives up when it asks for more than the longest wait", async () => {
      const short = run([() => new Response("busy", { status: 429, headers: { "retry-after": "3" } }), ok]);
      expect(await short.complete([])).toBe("done");
      expect(short.sleeps).toEqual([3000]);
      const long = run([() => new Response("busy", { status: 429, headers: { "retry-after": "120" } }), ok]);
      await expect(long.complete([])).rejects.toThrow("429");
      expect(long.fetch).toHaveBeenCalledTimes(1);
      expect(long.sleeps).toEqual([]);
    });

    it("retries: 0 turns it off", async () => {
      const { complete, fetch } = run([() => new Response("busy", { status: 503 }), ok], { retries: 0 });
      await expect(complete([])).rejects.toThrow("503");
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });
});
