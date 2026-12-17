import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  TRACKING_COOKIE_MAX_AGE,
  getStoredTrackingParam,
  pickTrackingParams,
  readTrackingCookie,
  setTrackingCookies,
  storeTrackingParam,
  trackingCookieString,
  withTrackingParams,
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

  function stubBrowser(opts: { blocked?: boolean; protocol?: string } = {}) {
    const store = new Map<string, string>();
    const jar = new Map<string, string>();
    const localStorage = {
      getItem: (k: string) => { if (opts.blocked) throw new Error("blocked"); return store.get(k) ?? null; },
      setItem: (k: string, v: string) => { if (opts.blocked) throw new Error("blocked"); store.set(k, v); },
    };
    const document = {
      get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join("; "); },
      set cookie(s: string) { const [kv] = s.split(";"); const i = kv.indexOf("="); jar.set(kv.slice(0, i), kv.slice(i + 1)); },
    };
    vi.stubGlobal("window", { localStorage, location: { protocol: opts.protocol ?? "https:" } });
    vi.stubGlobal("document", document);
    return { store, jar, document };
  }

  it("stores in localStorage and a cookie", () => {
    const { store, jar } = stubBrowser();
    storeTrackingParam("var1", "caliente");
    expect(store.get("var1")).toBe("caliente");
    expect(jar.get("laneta_var1")).toBe("caliente");
  });

  it("prefers localStorage, then falls back to the cookie", () => {
    const { store, jar } = stubBrowser();
    jar.set("laneta_var2", "from-cookie");
    expect(getStoredTrackingParam("var2")).toBe("from-cookie");
    store.set("var2", "from-storage");
    expect(getStoredTrackingParam("var2")).toBe("from-storage");
    expect(getStoredTrackingParam("area")).toBeNull();
  });

  it("still works through the cookie when localStorage is blocked", () => {
    stubBrowser({ blocked: true });
    storeTrackingParam("area", "REF9");
    expect(getStoredTrackingParam("area")).toBe("REF9");
  });

  it("returns null on the server", () => {
    expect(getStoredTrackingParam("var1")).toBeNull();
  });
});
