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
});
