import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSportsCacheStore, setSportsRegistry, withSports, withSportsFeed } from "@/lib/sports";

/** Which source serves a vendor, decided from env: the sports service, or the odds feed itself. */
const ENV = ["SPORTS_VENDORS", "SPORTS_FEED_VENDORS", "SPORTS_API_URL", "SPORTS_API_KEY", "SPORTS_FEED_URL", "PERPLEXITY_API_KEY"] as const;
const saved: Partial<Record<(typeof ENV)[number], string | undefined>> = {};

beforeEach(() => {
  for (const name of ENV) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  setSportsCacheStore(null);
  setSportsRegistry(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  setSportsCacheStore(undefined);
  setSportsRegistry(undefined);
  vi.restoreAllMocks();
});

const answer = async (res: Promise<Response>) => ({ res: await res, body: await (await res).clone().json() });
const req = (path = "/x") => new Request(`http://localhost${path}`);

describe("sports configuration", () => {
  it("a vendor served by the odds feed needs only SPORTS_FEED_URL, no sports-service key", async () => {
    process.env.SPORTS_VENDORS = "vendor-a";
    process.env.SPORTS_FEED_VENDORS = "vendor-a";
    process.env.SPORTS_FEED_URL = "https://feed.test";
    let sawPopulate = false;
    let sawFeed = false;
    const { res } = await answer(
      withSports(req(), "t", async (sports) => {
        sawPopulate = typeof sports.populate === "function";
        sawFeed = !!sports.feed;
        return { success: true };
      }),
    );
    expect(res.status).toBe(200);
    expect(sawPopulate && sawFeed).toBe(true);
  });

  it("vendors not listed in SPORTS_FEED_VENDORS still need the sports service", async () => {
    process.env.SPORTS_VENDORS = "vendor-a,vendor-b";
    process.env.SPORTS_FEED_VENDORS = "vendor-a";
    process.env.SPORTS_FEED_URL = "https://feed.test";
    const { res, body } = await answer(withSports(req(), "t", async () => ({ success: true })));
    expect(res.status).toBe(503);
    expect(body).toEqual({ success: false, error: "Sports service is not configured" });
  });

  it("with both configured, each vendor gets its own source", async () => {
    process.env.SPORTS_VENDORS = "vendor-a,vendor-b";
    process.env.SPORTS_FEED_VENDORS = "vendor-b";
    process.env.SPORTS_FEED_URL = "https://feed.test";
    process.env.SPORTS_API_URL = "https://service.test";
    process.env.SPORTS_API_KEY = "k";
    const flags = async (vendor: string) => {
      let populate = false;
      await withSports(req(`/x?vendor=${vendor}`), "t", async (sports) => ((populate = !!sports.populate), { success: true }));
      return populate;
    };
    expect(await flags("vendor-a")).toBe(true); // the service provider can populate too
    const feedOnly = await answer(withSportsFeed(req("/x?vendor=vendor-b"), "t", async () => ({ success: true })));
    expect(feedOnly.res.status).toBe(200); // the odds-feed provider has the raw feed
  });

  it.each([
    ["a feed vendor that isn't in SPORTS_VENDORS", { SPORTS_VENDORS: "vendor-a", SPORTS_FEED_VENDORS: "vendor-z", SPORTS_FEED_URL: "https://feed.test", SPORTS_API_URL: "https://s.test", SPORTS_API_KEY: "k" }],
    ["feed vendors without SPORTS_FEED_URL", { SPORTS_VENDORS: "vendor-a", SPORTS_FEED_VENDORS: "vendor-a" }],
  ])("503 'not configured' for %s", async (_name, env) => {
    Object.assign(process.env, env);
    const { res } = await answer(withSports(req(), "t", async () => ({ success: true })));
    expect(res.status).toBe(503);
  });
});
