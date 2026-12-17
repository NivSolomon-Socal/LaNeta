import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  ATTRIBUTION_PARAMS,
  REF_COOKIE,
  REF_SIGNUP_GRACE_MS,
  REF_TTL_MS,
  TRACKING_COOKIE_MAX_AGE,
  cookieString,
  getStoredTrackingParam,
  hasPendingRef,
  isRefRejected,
  landingParams,
  migrateLegacyStorage,
  parseStoredRef,
  pathWithParams,
  pickTrackingParams,
  readCookie,
  readStoredTracking,
  refAppliesToAccount,
  refCookieMaxAge,
  refDecision,
  refFromCookies,
  resolveRef,
  resolveTracking,
  saveAttribution,
  serializeRef,
  trackingFromCookies,
} from "./attribution";

const NOW = 1_800_000_000_000;
const ONE_YEAR = 31_536_000;
const ORIGIN = "https://app.laneta.mx";

/** Runs the proxy's save on a request and returns the Set-Cookie headers. */
function proxySave(url: string, cookies: Record<string, string> = {}, now = NOW) {
  const req = new NextRequest(url);
  for (const [k, v] of Object.entries(cookies)) req.cookies.set(k, v);
  const res = NextResponse.next();
  saveAttribution(req.nextUrl, res.cookies, req.cookies, now);
  return res.headers.getSetCookie();
}
const cookieNamed = (headers: string[], name: string) => headers.find((h) => h.startsWith(`${name}=`));
/** A Set-Cookie header read back as a request would (Next decodes the value). */
function readBack(header: string) {
  return new NextRequest(ORIGIN, { headers: { cookie: header.split(";")[0]! } }).cookies;
}

describe("landingParams", () => {
  it("returns the URL params as they are when there is no redirect_url", () => {
    expect(landingParams("?ref=ABC&var1=x", ORIGIN).toString()).toBe("ref=ABC&var1=x");
  });

  it("reads the params of the page a signed-out visitor was sent away from (Clerk redirect_url)", () => {
    const redirect = encodeURIComponent(`${ORIGIN}/dashboard?ref=ABC&var1=fb&var2=camp7&area=mx`);
    const p = landingParams(`?redirect_url=${redirect}`, ORIGIN);
    expect([p.get("ref"), p.get("var1"), p.get("var2"), p.get("area")]).toEqual(["ABC", "fb", "camp7", "mx"]);
  });

  it("accepts a relative redirect_url", () => {
    expect(landingParams(`?redirect_url=${encodeURIComponent("/event/1?ref=ABC")}`, ORIGIN).get("ref")).toBe("ABC");
  });

  it("a param on the URL itself wins over the one in redirect_url", () => {
    const redirect = encodeURIComponent(`${ORIGIN}/dashboard?ref=OLD`);
    expect(landingParams(`?ref=NEW&redirect_url=${redirect}`, ORIGIN).get("ref")).toBe("NEW");
  });

  it("reads a redirect_url on another host (Clerk may build it with an internal host behind a proxy)", () => {
    const redirect = encodeURIComponent("http://10.0.0.5:8080/dashboard?ref=ABC");
    expect(landingParams(`?redirect_url=${redirect}`, ORIGIN).get("ref")).toBe("ABC");
  });

  it("ignores an unreadable redirect_url", () => {
    expect(landingParams("?redirect_url=http%3A%2F%2F%5B&var1=x", ORIGIN).get("var1")).toBe("x");
  });
});

describe("pathWithParams", () => {
  it("appends every param, repeated ones included", () => {
    expect(pathWithParams("/sign-in", { ref: "ABC", var1: "fb", var2: "c 7" })).toBe("/sign-in?ref=ABC&var1=fb&var2=c+7");
    expect(pathWithParams("/sign-in", { a: ["1", "2"], b: undefined })).toBe("/sign-in?a=1&a=2");
  });
  it("returns the bare path with nothing to add", () => {
    expect(pathWithParams("/sign-in", {})).toBe("/sign-in");
  });
  it("keeps only the given keys", () => {
    expect(pathWithParams("/sign-in", { ref: "ABC", utm_source: "x", var2: "c7" }, ATTRIBUTION_PARAMS)).toBe("/sign-in?ref=ABC&var2=c7");
  });
});

describe("pickTrackingParams", () => {
  it("returns only the tracked params present", () => {
    expect(pickTrackingParams(new URLSearchParams("var1=n&x=1&area=&ref=A"))).toEqual({ var1: "n" });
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

describe("invite code rules", () => {
  it("parseStoredRef: the code while within 30 days, null after", () => {
    expect(parseStoredRef(serializeRef("ABC", NOW), NOW + REF_TTL_MS)).toEqual({ code: "ABC", savedAt: NOW });
    expect(parseStoredRef(serializeRef("ABC", NOW), NOW + REF_TTL_MS + 1)).toBeNull();
  });
  it("parseStoredRef: null for nothing, no timestamp or unreadable values", () => {
    for (const v of [null, undefined, "", "ABC123", "{bad", '{"code":"A"}', '{"code":1,"savedAt":1}']) {
      expect(parseStoredRef(v, NOW)).toBeNull();
    }
  });
  it("resolveRef: a new code is saved now, a different one replaces it", () => {
    expect(resolveRef(null, "ABC", NOW)).toEqual({ code: "ABC", savedAt: NOW });
    expect(resolveRef({ code: "OLD", savedAt: NOW - 1000 }, "NEW", NOW)).toEqual({ code: "NEW", savedAt: NOW });
  });
  it("resolveRef: the same code keeps its first time; no or blank code changes nothing", () => {
    expect(resolveRef({ code: "ABC", savedAt: NOW - 1000 }, "ABC", NOW)).toBeNull();
    expect(resolveRef(null, "", NOW)).toBeNull();
    expect(resolveRef(null, " ", NOW)).toBeNull();
    expect(resolveRef(null, null, NOW)).toBeNull();
  });

  const iso = (ms: number) => new Date(ms).toISOString();
  it("refAppliesToAccount: only to an account created after the code was saved, with grace", () => {
    expect(refAppliesToAccount(NOW, iso(NOW + 5 * 60_000))).toBe(true);
    expect(refAppliesToAccount(NOW, NOW)).toBe(true);
    expect(refAppliesToAccount(NOW, iso(NOW - REF_SIGNUP_GRACE_MS))).toBe(true);
    expect(refAppliesToAccount(NOW, iso(NOW - REF_SIGNUP_GRACE_MS - 1))).toBe(false);
  });
  it("refAppliesToAccount: decides nothing when the creation time is unknown", () => {
    for (const v of [undefined, null, "", "not a date"]) expect(refAppliesToAccount(NOW, v)).toBeNull();
  });

  it("refDecision", () => {
    const saved = serializeRef("ABC", NOW);
    expect(refDecision(undefined, NOW, NOW)).toEqual({ action: "none" });
    expect(refDecision("{bad", NOW, NOW)).toEqual({ action: "drop" });
    expect(refDecision(serializeRef("ABC", NOW - REF_TTL_MS - 1), NOW, NOW)).toEqual({ action: "drop" });
    expect(refDecision(saved, null, NOW)).toEqual({ action: "wait" });
    expect(refDecision(saved, NOW - 30 * 24 * 3_600_000, NOW)).toEqual({ action: "drop" });
    expect(refDecision(saved, NOW + 60_000, NOW)).toEqual({ action: "send", code: "ABC" });
  });

  it("isRefRejected: only when the code itself was refused", () => {
    for (const s of [400, 409, 422]) expect(isRefRejected(s)).toBe(true);
    for (const s of [200, 401, 403, 404, 405, 410, 429, 500, 502]) expect(isRefRejected(s)).toBe(false);
  });
});

describe("saveAttribution (proxy)", () => {
  it("sets a 1-year cookie per affiliate param and a 30-day ref cookie", () => {
    const headers = proxySave(`${ORIGIN}/?var1=caliente&var2=abc123&area=REF9&ref=INV1`);
    expect(headers).toHaveLength(4);
    for (const [name, value] of [["laneta_var1", "caliente"], ["laneta_var2", "abc123"], ["laneta_area", "REF9"]]) {
      const c = cookieNamed(headers, name)!;
      expect(c).toContain(`${name}=${value}`);
      expect(c).toContain(`Max-Age=${ONE_YEAR}`);
      expect(c).toContain("Path=/");
      expect(c.toLowerCase()).toContain("samesite=lax");
      expect(c).toContain("Secure");
      expect(c.toLowerCase()).not.toContain("httponly");
    }
    const ref = cookieNamed(headers, REF_COOKIE)!;
    expect(ref).toContain(`Max-Age=${REF_TTL_MS / 1000}`);
    expect(refFromCookies(readBack(ref), NOW)).toEqual({ code: "INV1", savedAt: NOW });
  });

  it("is one year for affiliates", () => {
    expect(TRACKING_COOKIE_MAX_AGE).toBe(ONE_YEAR);
  });

  it("saves the params inside Clerk's redirect_url (signed-out visit to a protected page)", () => {
    const redirect = encodeURIComponent(`${ORIGIN}/futbol?ref=ABC&var1=fb&var2=c7`);
    const headers = proxySave(`${ORIGIN}/sign-in?redirect_url=${redirect}`);
    expect(cookieNamed(headers, "laneta_var1")).toContain("laneta_var1=fb");
    expect(refFromCookies(readBack(cookieNamed(headers, REF_COOKIE)!), NOW)?.code).toBe("ABC");
  });

  it("is not Secure over http (local dev)", () => {
    expect(proxySave("http://localhost:3000/?var1=n")[0]).not.toContain("Secure");
  });

  it("keeps a partner already in the cookies (first click wins)", () => {
    expect(proxySave(`${ORIGIN}/?var1=partnerY&var2=click-Y`, { laneta_var1: "partnerX", laneta_var2: "click-X" })).toEqual([]);
  });

  it("adds only a missing area next to a stored partner", () => {
    const headers = proxySave(`${ORIGIN}/?area=REF9`, { laneta_var1: "partnerX" });
    expect(headers).toHaveLength(1);
    expect(headers[0]).toContain("laneta_area=REF9");
  });

  it("a different code replaces the saved one; the same code keeps its time", () => {
    const old = serializeRef("OLD", NOW - 1000);
    const replaced = proxySave(`${ORIGIN}/?ref=NEW`, { [REF_COOKIE]: old });
    expect(refFromCookies(readBack(replaced[0]!), NOW)).toEqual({ code: "NEW", savedAt: NOW });
    expect(proxySave(`${ORIGIN}/?ref=OLD`, { [REF_COOKIE]: old })).toEqual([]);
  });

  it("the same code after the saved one expired gets a new time", () => {
    const expired = serializeRef("ABC", NOW - REF_TTL_MS - 1);
    const headers = proxySave(`${ORIGIN}/?ref=ABC`, { [REF_COOKIE]: expired });
    expect(refFromCookies(readBack(headers[0]!), NOW)).toEqual({ code: "ABC", savedAt: NOW });
  });

  it("sets nothing without attribution params", () => {
    expect(proxySave(`${ORIGIN}/?utm_source=x&ref=`)).toEqual([]);
  });
});

describe("cookie helpers", () => {
  it("refCookieMaxAge is what's left of the 30 days, at least 1s", () => {
    expect(refCookieMaxAge(NOW, NOW)).toBe(REF_TTL_MS / 1000);
    expect(refCookieMaxAge(NOW - REF_TTL_MS, NOW)).toBe(1);
  });
  it("builds a document.cookie string and reads it back", () => {
    expect(cookieString("laneta_var2", "a b", ONE_YEAR, true)).toBe(`laneta_var2=a%20b; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax; Secure`);
    expect(cookieString("laneta_var1", "n", 1, false)).not.toContain("Secure");
    const header = "other=1; laneta_var2=a%20b; laneta_var1=n";
    expect(readCookie(header, "laneta_var2")).toBe("a b");
    expect(readCookie(header, "laneta_area")).toBeNull();
    expect(readCookie("laneta_area=%E0%A4%A", "laneta_area")).toBeNull();
  });
  it("trackingFromCookies reads the affiliate set", () => {
    const req = new NextRequest(ORIGIN);
    req.cookies.set("laneta_var1", "n");
    req.cookies.set("laneta_area", "a");
    expect(trackingFromCookies(req.cookies)).toEqual({ var1: "n", area: "a" });
  });
});

describe("browser", () => {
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
        const [kv] = s.split(";"); const i = kv!.indexOf("=");
        if (/Max-Age=0\b/.test(s)) jar.delete(kv!.slice(0, i)); else jar.set(kv!.slice(0, i), kv!.slice(i + 1));
      },
    };
    vi.stubGlobal("window", { localStorage, location: { protocol: "https:" } });
    vi.stubGlobal("document", document);
    return { store, jar };
  }

  it("reads the affiliate set from the cookies", () => {
    const { jar } = stubBrowser();
    jar.set("laneta_var1", "partnerX"); jar.set("laneta_var2", "click-X");
    expect(readStoredTracking()).toEqual({ var1: "partnerX", var2: "click-X" });
    expect(getStoredTrackingParam("var2")).toBe("click-X");
  });

  it("moves an older build's localStorage values into the cookies and deletes them", () => {
    const { store, jar } = stubBrowser();
    store.set("var1", "partnerX"); store.set("var2", "click-X"); store.set("area", "mx");
    store.set("ref", serializeRef("INV1", NOW - 1000));
    migrateLegacyStorage(NOW);
    expect(store.size).toBe(0);
    expect(jar.get("laneta_var1")).toBe("partnerX");
    expect(jar.get("laneta_area")).toBe("mx");
    expect(parseStoredRef(decodeURIComponent(jar.get(REF_COOKIE)!), NOW)).toEqual({ code: "INV1", savedAt: NOW - 1000 });
  });

  it("migration: a partner already in the cookies wins, and a cookie code is kept", () => {
    const { store, jar } = stubBrowser();
    jar.set("laneta_var1", "partnerY");
    jar.set(REF_COOKIE, encodeURIComponent(serializeRef("COOKIE", NOW)));
    store.set("var1", "partnerX"); store.set("var2", "click-X");
    store.set("ref", serializeRef("LOCAL", NOW - 1000));
    migrateLegacyStorage(NOW);
    expect(Object.fromEntries(jar)).toEqual({ laneta_var1: "partnerY", [REF_COOKIE]: encodeURIComponent(serializeRef("COOKIE", NOW)) });
    expect(store.size).toBe(0);
  });

  it("migration drops an expired or timestamp-less localStorage code", () => {
    const { store, jar } = stubBrowser();
    store.set("ref", "ABC123");
    migrateLegacyStorage(NOW);
    expect(jar.has(REF_COOKIE)).toBe(false);
    expect(store.size).toBe(0);
  });

  it("readStoredTracking picks up values still in localStorage", () => {
    const { store } = stubBrowser();
    store.set("var1", "partnerX");
    expect(readStoredTracking()).toEqual({ var1: "partnerX" });
  });

  it("hasPendingRef is true only for an unexpired code", () => {
    const { jar } = stubBrowser();
    expect(hasPendingRef(NOW)).toBe(false);
    jar.set(REF_COOKIE, encodeURIComponent(serializeRef("ABC", NOW)));
    expect(hasPendingRef(NOW)).toBe(true);
    expect(hasPendingRef(NOW + REF_TTL_MS + 1)).toBe(false);
  });

  it("still reads the cookies when localStorage is blocked", () => {
    const { jar } = stubBrowser({ blocked: true });
    jar.set("laneta_area", "REF9");
    expect(readStoredTracking()).toEqual({ area: "REF9" });
  });

  it("returns nothing on the server", () => {
    expect(readStoredTracking()).toEqual({});
    expect(getStoredTrackingParam("var1")).toBeNull();
    expect(hasPendingRef()).toBe(false);
  });
});
