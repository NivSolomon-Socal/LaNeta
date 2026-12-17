import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  TRACKING_COOKIE_MAX_AGE,
  captureTracking,
  getStoredTrackingParam,
  pickTrackingParams,
  readStoredTracking,
  readTrackingCookie,
  resolveTracking,
  setTrackingCookies,
  trackingCookieString,
  withTrackingParams,
  writeStoredTracking,
} from "./tracking-params";

const ONE_YEAR = 31_536_000;

describe("withTrackingParams", () => {
  it("keeps var1, var2 and area on the redirect target", () => {
    expect(withTrackingParams("/sign-in", { var1: "caliente", var2: "abc123", area: "REF9" }))
      .toBe("/sign-in?var1=caliente&var2=abc123&area=REF9");
  });

  it("drops other and empty params, and takes the first of repeated ones", () => {
    expect(withTrackingParams("/sign-in", { utm_source: "x", var1: "", var2: ["a", "b"] }))
      .toBe("/sign-in?var2=a");
  });

  it("returns the bare path with no tracked params", () => {
    expect(withTrackingParams("/sign-in", {})).toBe("/sign-in");
  });

  it("encodes values", () => {
    expect(withTrackingParams("/sign-in", { var2: "a b&c" })).toBe("/sign-in?var2=a+b%26c");
  });
});

describe("resolveTracking (first click wins, partner kept as one set)", () => {
  const X = { var1: "partnerX", var2: "click-X", area: "REF-X" };

  it("saves the first link whole", () => {
    expect(resolveTracking({}, X)).toEqual(X);
  });

  it("ignores a second full link from another partner", () => {
    expect(resolveTracking(X, { var1: "partnerY", var2: "click-Y", area: "REF-Y" })).toEqual(X);
  });

  it("never mixes in pieces of a partial second link", () => {
    expect(resolveTracking({ var1: "partnerX", var2: "click-X" }, { var1: "partnerY" })).toEqual({ var1: "partnerX", var2: "click-X" });
    expect(resolveTracking({ var1: "partnerX" }, { var2: "click-Y", area: "REF-Y" })).toEqual({ var1: "partnerX" });
  });

  it("takes var1 and var2 of the first link together: one it lacks stays empty", () => {
    expect(resolveTracking({}, { var1: "partnerX" })).toEqual({ var1: "partnerX" });
  });

  it("fills area from an area-only link only while it's empty", () => {
    expect(resolveTracking({ var1: "partnerX" }, { area: "REF9" })).toEqual({ var1: "partnerX", area: "REF9" });
    expect(resolveTracking({ area: "FIRST" }, { area: "SECOND" })).toEqual({ area: "FIRST" });
  });

  it("keeps an earlier area when the first partner arrives", () => {
    expect(resolveTracking({ area: "FIRST" }, X)).toEqual({ var1: "partnerX", var2: "click-X", area: "FIRST" });
  });

  it("changes nothing for a link without tracked params", () => {
    expect(resolveTracking(X, {})).toEqual(X);
    expect(resolveTracking({}, {})).toEqual({});
  });
});

describe("pickTrackingParams", () => {
  it("returns only the tracked params present", () => {
    expect(pickTrackingParams(new URLSearchParams("var1=n&x=1&area="))).toEqual({ var1: "n" });
  });
});

describe("setTrackingCookies (proxy)", () => {
  it("is one year", () => {
    expect(TRACKING_COOKIE_MAX_AGE).toBe(ONE_YEAR);
  });

  it("sets a 1-year cookie per tracked param on a request to the app root", () => {
    const req = new NextRequest("https://app.laneta.mx/?var1=caliente&var2=abc123&area=REF9");
    const res = NextResponse.next();
    setTrackingCookies(req.nextUrl, res.cookies);

    const header = res.headers.getSetCookie();
    expect(header).toHaveLength(3);
    for (const [name, value] of [["laneta_var1", "caliente"], ["laneta_var2", "abc123"], ["laneta_area", "REF9"]]) {
      const c = header.find(h => h.startsWith(`${name}=`))!;
      expect(c).toContain(`${name}=${value}`);
      expect(c).toContain(`Max-Age=${ONE_YEAR}`);
      expect(c).toContain("Path=/");
      expect(c.toLowerCase()).toContain("samesite=lax");
      expect(c).toContain("Secure");
    }
  });

  it("is not Secure over http (local dev)", () => {
    const res = NextResponse.next();
    setTrackingCookies(new URL("http://localhost:3000/?var1=n"), res.cookies);
    expect(res.headers.getSetCookie()[0]).not.toContain("Secure");
  });

  it("keeps a partner already in the request's cookies (first click wins)", () => {
    const req = new NextRequest("https://app.laneta.mx/?var1=partnerY&var2=click-Y");
    req.cookies.set("laneta_var1", "partnerX");
    req.cookies.set("laneta_var2", "click-X");
    const res = NextResponse.next();
    setTrackingCookies(req.nextUrl, res.cookies, req.cookies);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("adds only a missing area next to a stored partner", () => {
    const req = new NextRequest("https://app.laneta.mx/?area=REF9");
    req.cookies.set("laneta_var1", "partnerX");
    const res = NextResponse.next();
    setTrackingCookies(req.nextUrl, res.cookies, req.cookies);
    const header = res.headers.getSetCookie();
    expect(header).toHaveLength(1);
    expect(header[0]).toContain("laneta_area=REF9");
  });

  it("sets nothing without tracked params", () => {
    const res = NextResponse.next();
    setTrackingCookies(new URL("https://app.laneta.mx/?utm_source=x"), res.cookies);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("cookie string helpers", () => {
  it("builds a 1-year document.cookie string", () => {
    expect(trackingCookieString("var2", "a b", true))
      .toBe(`laneta_var2=a%20b; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax; Secure`);
    expect(trackingCookieString("var1", "n", false)).not.toContain("Secure");
  });

  it("reads a value back from a cookie header", () => {
    const header = "other=1; laneta_var2=a%20b; laneta_var1=n";
    expect(readTrackingCookie(header, "var2")).toBe("a b");
    expect(readTrackingCookie(header, "var1")).toBe("n");
    expect(readTrackingCookie(header, "area")).toBeNull();
    expect(readTrackingCookie("laneta_area=%E0%A4%A", "area")).toBeNull();
  });
});

describe("browser storage", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubBrowser(opts: { blocked?: boolean } = {}) {
    const store = new Map<string, string>();
    const jar = new Map<string, string>();
    const localStorage = {
      getItem: (k: string) => { if (opts.blocked) throw new Error("blocked"); return store.get(k) ?? null; },
      setItem: (k: string, v: string) => { if (opts.blocked) throw new Error("blocked"); store.set(k, v); },
      removeItem: (k: string) => { if (opts.blocked) throw new Error("blocked"); store.delete(k); },
    };
    const document = {
      get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join("; "); },
      set cookie(s: string) {
        const [kv] = s.split(";"); const i = kv.indexOf("=");
        if (/Max-Age=0/.test(s)) jar.delete(kv.slice(0, i)); else jar.set(kv.slice(0, i), kv.slice(i + 1));
      },
    };
    vi.stubGlobal("window", { localStorage, location: { protocol: "https:" } });
    vi.stubGlobal("document", document);
    return { store, jar };
  }

  it("writes the set to localStorage and 1-year cookies, removing values not in it", () => {
    const { store, jar } = stubBrowser();
    store.set("var2", "old"); jar.set("laneta_var2", "old");
    writeStoredTracking({ var1: "partnerX", area: "REF9" });
    expect(Object.fromEntries(store)).toEqual({ var1: "partnerX", area: "REF9" });
    expect(Object.fromEntries(jar)).toEqual({ laneta_var1: "partnerX", laneta_area: "REF9" });
  });

  it("captures the first link and keeps it when a second partner's link arrives", () => {
    const { store, jar } = stubBrowser();
    captureTracking({ var1: "partnerX", var2: "click-X" });
    expect(captureTracking({ var1: "partnerY", var2: "click-Y" })).toEqual({ var1: "partnerX", var2: "click-X" });
    expect(store.get("var2")).toBe("click-X");
    expect(jar.get("laneta_var2")).toBe("click-X");
  });

  it("takes the partner from one store only, never half from each", () => {
    const { store, jar } = stubBrowser();
    store.set("var1", "partnerX");                // from before cookies existed
    jar.set("laneta_var1", "partnerY"); jar.set("laneta_var2", "click-Y"); // set by the proxy for a later link
    expect(readStoredTracking()).toEqual({ var1: "partnerX" });
    expect(getStoredTrackingParam("var2")).toBeNull();
    captureTracking({ var1: "partnerY", var2: "click-Y" });
    expect(Object.fromEntries(jar)).toEqual({ laneta_var1: "partnerX" }); // cookies brought in step
  });

  it("falls back to the cookies when localStorage has no partner", () => {
    const { jar } = stubBrowser();
    jar.set("laneta_var1", "partnerX"); jar.set("laneta_var2", "click-X");
    expect(readStoredTracking()).toEqual({ var1: "partnerX", var2: "click-X" });
  });

  it("still works through the cookies when localStorage is blocked", () => {
    stubBrowser({ blocked: true });
    captureTracking({ var1: "partnerX", area: "REF9" });
    expect(readStoredTracking()).toEqual({ var1: "partnerX", area: "REF9" });
  });

  it("returns nothing on the server", () => {
    expect(readStoredTracking()).toEqual({});
    expect(getStoredTrackingParam("var1")).toBeNull();
  });
});
