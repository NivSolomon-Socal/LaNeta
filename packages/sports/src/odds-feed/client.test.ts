import { describe, expect, it, vi } from "vitest";
import { SportsError } from "../errors";
import { createOddsFeedClient } from "./client";

const xml = (body: string, status = "OK") => `<?xml version="1.0"?><ContentAPI><status>${status}</status>${body}</ContentAPI>`;
const answer = (text: string, init: ResponseInit = {}) => vi.fn(async () => new Response(text, init));
const client = (fetch: typeof globalThis.fetch) => createOddsFeedClient({ baseUrl: "https://feed.test/", fetch });
const fail = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (err) {
    return err as SportsError;
  }
  throw new Error("expected a rejection");
};

describe("createOddsFeedClient", () => {
  it("asks /odds_feed with the operation as `key`, and reads the XML like laneta-server did", async () => {
    const fetch = answer(xml(`<Sport sport_code="FOOT" name="Fútbol"><SBClass><SBType id="1"><Ev ev_id="7"/></SBType></SBClass></Sport>`));
    const data = await client(fetch).request("get_events_for_sport", { sport_code: "FOOT" });
    expect((fetch.mock.calls as unknown as [string][])[0]![0]).toBe("https://feed.test/odds_feed?key=get_events_for_sport&sport_code=FOOT");
    // attributes merged into the element; a list of one is an object
    expect(data.Sport).toMatchObject({ sport_code: "FOOT", name: "Fútbol" });
    expect(data.Sport.SBClass.SBType).toMatchObject({ id: "1", Ev: { ev_id: "7" } });
  });

  it("404 when a sport is required and the answer has none", async () => {
    const err = await fail(client(answer(xml(""))).request("get_sports", {}, { requireSport: true }));
    expect(err).toMatchObject({ status: 404, message: "Not found", source: "get_sports" });
  });

  it("keeps the feed's own message out of the error we answer with", async () => {
    const err = await fail(client(answer(xml("<message>key 1234 for vendor X is invalid</message>", "ERROR"))).request("get_sports"));
    expect(err).toMatchObject({ status: 502, message: "Invalid response from odds feed", upstreamMessage: "key 1234 for vendor X is invalid" });
    expect(err.message).not.toMatch(/vendor|1234/);
  });

  it.each([
    [404, 404],
    [500, 503],
    [403, 502],
  ])("an HTTP %i from the feed is our %i", async (upstream, ours) => {
    const err = await fail(client(answer("nope", { status: upstream })).request("get_sports"));
    expect(err).toMatchObject({ status: ours, upstreamStatus: upstream });
  });

  it("502 for a body that isn't XML, 503 when the feed doesn't answer", async () => {
    expect(await fail(client(answer("<html")).request("x"))).toMatchObject({ status: 502 });
    expect(await fail(client(answer('{"a":1}')).request("x"))).toMatchObject({ status: 502 });
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await fail(client(down).request("x"))).toMatchObject({ status: 503, message: "Odds feed is not responding" });
  });

  describe("retries", () => {
    const good = () => new Response(xml("<Sport/>"));
    const sequence = (...answers: (() => Response)[]) => {
      let i = 0;
      return vi.fn(async () => answers[Math.min(i++, answers.length - 1)]!());
    };
    const retrying = (fetch: typeof globalThis.fetch, extra: Partial<Parameters<typeof createOddsFeedClient>[0]> = {}) => {
      const sleeps: number[] = [];
      const feed = createOddsFeedClient({ baseUrl: "https://feed.test", fetch, sleep: async (ms) => void sleeps.push(ms), random: () => 0.5, ...extra });
      return { feed, sleeps };
    };

    it("retries a 429, 502, 503, 504 or a network error and returns the later answer", async () => {
      for (const fail of [() => new Response("x", { status: 429 }), () => new Response("x", { status: 502 }), () => new Response("x", { status: 503 }), () => new Response("x", { status: 504 }), () => { throw new TypeError("fetch failed"); }]) {
        const fetch = sequence(fail, good);
        const { feed, sleeps } = retrying(fetch);
        await expect(feed.request("get_sports")).resolves.toBeTruthy();
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(sleeps).toEqual([300]);
      }
    });

    it("waits longer each time (300 ms, 600 ms) and stops after 2 retries", async () => {
      const fetch = sequence(() => new Response("x", { status: 503 }));
      const { feed, sleeps } = retrying(fetch);
      expect(await fail(feed.request("get_sports"))).toMatchObject({ status: 503, upstreamStatus: 503 });
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(sleeps).toEqual([300, 600]);
    });

    it("a 429 that never clears is our 503 with a Retry-After, and no feed message", async () => {
      const { feed } = retrying(sequence(() => new Response("x", { status: 429, headers: { "retry-after": "2" } })), { retries: 1 });
      expect(await fail(feed.request("get_sports"))).toMatchObject({ status: 503, upstreamStatus: 429, retryAfter: 2, message: "Odds feed is busy, try again shortly" });
    });

    it("without a Retry-After header a 429 tells callers to wait 30 s", async () => {
      const { feed } = retrying(sequence(() => new Response("x", { status: 429 })), { retries: 0 });
      expect(await fail(feed.request("get_sports"))).toMatchObject({ status: 503, retryAfter: 30 });
    });

    it("honours a short Retry-After but does not wait for a long one", async () => {
      const short = sequence(() => new Response("x", { status: 429, headers: { "retry-after": "2" } }), good);
      const a = retrying(short);
      await a.feed.request("get_sports");
      expect(a.sleeps).toEqual([2000]);

      const long = sequence(() => new Response("x", { status: 429, headers: { "retry-after": "60" } }), good);
      const b = retrying(long);
      expect(await fail(b.feed.request("get_sports"))).toMatchObject({ status: 503, retryAfter: 60 });
      expect(long).toHaveBeenCalledTimes(1);
      expect(b.sleeps).toEqual([]);
    });

    it("does not retry a timeout, a 404, a 403 or a bad body", async () => {
      const timeout = sequence(() => { throw new DOMException("timed out", "TimeoutError"); });
      expect(await fail(retrying(timeout).feed.request("x"))).toMatchObject({ status: 503, message: "Odds feed is not responding" });
      expect(timeout).toHaveBeenCalledTimes(1);
      for (const answer of [() => new Response("x", { status: 404 }), () => new Response("x", { status: 403 }), () => new Response("<html"), () => new Response("x", { status: 500 })]) {
        const fetch = sequence(answer);
        await fail(retrying(fetch).feed.request("x"));
        expect(fetch).toHaveBeenCalledTimes(1);
      }
    });

    it("retries: 0 turns it off", async () => {
      const fetch = sequence(() => new Response("x", { status: 503 }), good);
      await fail(retrying(fetch, { retries: 0 }).feed.request("x"));
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });
});
