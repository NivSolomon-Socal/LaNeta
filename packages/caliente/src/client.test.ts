import { describe, expect, it, vi } from "vitest";
import { CalienteError, createCalienteClient } from "./client";
import { ALL_MARKETS, NOT_OK, OK_WITHOUT_SPORT, SPORTS } from "./fixtures/feed-samples";

function fakeFetch(body: string, init: { status?: number; statusText?: string } = {}) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(body, { status: init.status ?? 200, statusText: init.statusText }));
}

async function caught(promise: Promise<unknown>): Promise<CalienteError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(CalienteError);
    return error as CalienteError;
  }
  throw new Error("expected the call to fail");
}

describe("createCalienteClient", () => {
  it("calls <base>/odds_feed with the feed key first, then the params", async () => {
    const fetch = fakeFetch(SPORTS);
    await createCalienteClient({ baseUrl: "https://feed.example/", fetch }).request("get_events_for_type", { lang: "en", sb_type_id: 19157 });

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://feed.example/odds_feed?key=get_events_for_type&lang=en&sb_type_id=19157");
    expect(new Headers(init?.headers).get("accept")).toBe("application/xml, application/json");
  });

  it("returns ContentAPI converted like laneta-server (attributes merged, single children as objects)", async () => {
    const data = await createCalienteClient({ baseUrl: "https://f", fetch: fakeFetch(ALL_MARKETS) }).request("get_all_markets_for_event");

    expect(data.status).toBe("OK");
    const ev = (data.Sport as any).SBClass.SBType.Ev;
    expect(ev).toMatchObject({ ev_id: "26301", name: "Aston Villa v Norwich City", mkt_count: "3" });
    expect(ev.Mkt).toHaveLength(3);
    expect(ev.Mkt[0].Seln[0].Price).toEqual({
      prc_type: "LP",
      dec_prc: "1.95",
      frac_prc: "19/20",
      us_prc: "-107.0",
      bet_ref: "NDQzMDcxOToxOS8yMDo6MA",
    });
  });

  it("escapes param values", async () => {
    const fetch = fakeFetch(SPORTS);
    await createCalienteClient({ baseUrl: "https://f", fetch }).request("k", { mkt_sort: "A&key=evil" });
    expect(String(fetch.mock.calls[0]![0])).toBe("https://f/odds_feed?key=k&mkt_sort=A%26key%3Devil");
  });

  it("400 with Caliente's message when status isn't OK", async () => {
    const error = await caught(createCalienteClient({ baseUrl: "https://f", fetch: fakeFetch(NOT_OK) }).request("get_all_markets_for_event", { ev_id: 1 }));
    expect(error).toMatchObject({ status: 400, message: "Invalid ev_id", calienteStatus: "ERROR" });
    expect(error.details).toEqual({ request: "get_all_markets_for_event", params: { ev_id: 1 } });
  });

  it("400 when sport data is required but missing", async () => {
    const client = createCalienteClient({ baseUrl: "https://f", fetch: fakeFetch(OK_WITHOUT_SPORT) });
    await expect(client.request("get_sports")).resolves.toMatchObject({ status: "OK" });
    expect(await caught(client.request("get_sports", {}, { requireSportData: true }))).toMatchObject({
      status: 400,
      message: "No sport data in response",
    });
  });

  it.each([
    ["an HTTP error status (passed through)", fakeFetch("down", { status: 500, statusText: "Internal Server Error" }), 500, "Caliente API error: Internal Server Error"],
    ["an empty body", fakeFetch(""), 502, "No data received from Caliente API"],
    ["a JSON body", fakeFetch('{"ok":true}'), 400, "Invalid response from Caliente API"],
    ["broken XML", fakeFetch("<ContentAPI status="), 500, expect.stringMatching(/^Failed to parse XML/)],
    ["a network failure", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))), 503, "Caliente API is not responding"],
  ])("maps %s to %i", async (_case, fetch, status, message) => {
    const error = await caught(createCalienteClient({ baseUrl: "https://f", fetch }).request("get_sports"));
    expect(error.status).toBe(status);
    expect(error.message).toEqual(message);
  });

  it("503 when the feed doesn't answer within the timeout", async () => {
    const hanging = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))),
    );
    const started = Date.now();
    const error = await caught(createCalienteClient({ baseUrl: "https://f", fetch: hanging, timeoutMs: 50 }).request("get_sports"));
    expect(error.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
