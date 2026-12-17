import { createRedisClient, MemoryRateLimiter, RedisRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, clientIp, normalizeIp, RATE_LIMITS, setRateLimiter, TOO_MANY_REQUESTS, withRateLimit } from "./rate-limit";

const ctx = { params: Promise.resolve({}) };

function request(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/user/me", { method: "PATCH", headers: { "x-real-ip": "203.0.113.7", ...headers } });
}

beforeEach(() => {
  delete process.env.RATE_LIMIT_ENABLED;
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(() => setRateLimiter(undefined));

const ipRequest = (headers: Record<string, string>) => new Request("http://x", { headers });

describe("clientIp", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("prefers X-Real-IP (set by the proxy)", () => {
    expect(clientIp(ipRequest({ "x-real-ip": " 1.1.1.1 ", "x-forwarded-for": "9.9.9.9" }))).toBe("1.1.1.1");
  });

  it("otherwise uses the last X-Forwarded-For entry outside production, never the client-supplied first one", () => {
    expect(clientIp(ipRequest({ "x-forwarded-for": "6.6.6.6, 10.0.0.1, 2.2.2.2" }))).toBe("2.2.2.2");
  });

  it("ignores X-Forwarded-For in production (clients can write it)", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(clientIp(ipRequest({ "x-forwarded-for": "6.6.6.6" }))).toBe("unknown");
    expect(clientIp(ipRequest({ "x-real-ip": "1.1.1.1", "x-forwarded-for": "6.6.6.6" }))).toBe("1.1.1.1");
  });

  it("treats an invalid X-Real-IP as unknown in production instead of falling back", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(clientIp(ipRequest({ "x-real-ip": "not-an-ip", "x-forwarded-for": "6.6.6.6" }))).toBe("unknown");
  });

  it("falls through an invalid X-Real-IP to X-Forwarded-For outside production", () => {
    expect(clientIp(ipRequest({ "x-real-ip": "garbage", "x-forwarded-for": "2.2.2.2" }))).toBe("2.2.2.2");
  });

  it("falls back to 'unknown'", () => {
    expect(clientIp(new Request("http://x"))).toBe("unknown");
    expect(clientIp(ipRequest({ "x-forwarded-for": "junk" }))).toBe("unknown");
  });

  describe("from apps/client's server (X-Client-IP)", () => {
    const fromClient = (headers: Record<string, string>) =>
      ipRequest({ "x-real-ip": "10.0.0.5", "x-client-proxy-key": "proxy-secret", ...headers });

    beforeEach(() => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("CLIENT_PROXY_SECRET", "proxy-secret");
    });

    it("uses the player's IP when the proxy key is valid", () => {
      expect(clientIp(fromClient({ "x-client-ip": "198.51.100.9" }))).toBe("198.51.100.9");
      expect(clientIp(fromClient({ "x-client-ip": "2001:db8:1:2::abcd" }))).toBe("2001:db8:1:2::/64");
    });

    it("ignores X-Client-IP with a wrong or missing key", () => {
      expect(clientIp(fromClient({ "x-client-ip": "198.51.100.9", "x-client-proxy-key": "wrong" }))).toBe("10.0.0.5");
      expect(clientIp(ipRequest({ "x-real-ip": "10.0.0.5", "x-client-ip": "198.51.100.9" }))).toBe("10.0.0.5");
    });

    it("ignores X-Client-IP when CLIENT_PROXY_SECRET isn't set", () => {
      vi.stubEnv("CLIENT_PROXY_SECRET", "");
      expect(clientIp(ipRequest({ "x-real-ip": "10.0.0.5", "x-client-ip": "198.51.100.9", "x-client-proxy-key": "" }))).toBe("10.0.0.5");
    });

    it("falls back to X-Real-IP when X-Client-IP isn't a valid IP", () => {
      expect(clientIp(fromClient({ "x-client-ip": "junk" }))).toBe("10.0.0.5");
      expect(clientIp(fromClient({}))).toBe("10.0.0.5");
    });

    it("counts players behind the client's server separately", async () => {
      for (let i = 0; i < 100; i++) {
        expect((await checkRateLimit(fromClient({ "x-client-ip": "198.51.100.1" }), RATE_LIMITS.general)).blocked).toBeNull();
      }
      expect((await checkRateLimit(fromClient({ "x-client-ip": "198.51.100.1" }), RATE_LIMITS.general)).blocked?.status).toBe(429);
      expect((await checkRateLimit(fromClient({ "x-client-ip": "198.51.100.2" }), RATE_LIMITS.general)).blocked).toBeNull();
    });
  });
});

describe("normalizeIp", () => {
  it("accepts IPv4 as is", () => {
    expect(normalizeIp("203.0.113.7")).toBe("203.0.113.7");
  });

  it.each([
    ["empty", ""],
    ["missing", undefined],
    ["a word", "localhost"],
    ["a list", "1.1.1.1, 2.2.2.2"],
    ["a port", "1.1.1.1:8080"],
    ["brackets", "[2001:db8::1]"],
    ["an out-of-range octet", "1.1.1.256"],
    ["a zone id", "fe80::1%eth0"],
    ["a very long value", "1".repeat(1000)],
  ])("rejects %s", (_name, value) => {
    expect(normalizeIp(value)).toBeNull();
  });

  it("counts IPv6 by /64, whatever the spelling", () => {
    const prefix = "2001:db8:1:2::/64";
    expect(normalizeIp("2001:db8:1:2::1")).toBe(prefix);
    expect(normalizeIp("2001:0DB8:0001:0002:ffff:eeee:dddd:cccc")).toBe(prefix);
    expect(normalizeIp("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
    expect(normalizeIp("::1")).toBe("0:0:0:0::/64");
  });

  it("reads IPv4-mapped IPv6 as the IPv4 address", () => {
    expect(normalizeIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("::FFFF:cb00:7107")).toBe("203.0.113.7");
  });
});

describe("withRateLimit (sensitive: 10 per minute)", () => {
  const handler = vi.fn(async () => Response.json({ success: true }));
  const limited = withRateLimit(handler, RATE_LIMITS.sensitive);

  beforeEach(() => handler.mockClear());

  it("allows 10 requests with rate-limit headers, then answers 429", async () => {
    for (let i = 1; i <= 10; i++) {
      const res = await limited(request(), ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get("X-RateLimit-Limit")).toBe("10");
      expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(10 - i));
    }

    const res = await limited(request(), ctx);
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, error: TOO_MANY_REQUESTS });
    expect(body.retryAfter).toBeGreaterThan(0);
    expect(body.retryAfter).toBeLessThanOrEqual(60);
    expect(res.headers.get("Retry-After")).toBe(String(body.retryAfter));
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(handler).toHaveBeenCalledTimes(10); // the 11th never reaches the route
  });

  it("counts each IP separately", async () => {
    for (let i = 0; i < 10; i++) await limited(request(), ctx);
    expect((await limited(request(), ctx)).status).toBe(429);
    expect((await limited(request({ "x-real-ip": "198.51.100.1" }), ctx)).status).toBe(200);
  });

  it("can count by a custom key (e.g. the signed-in user)", async () => {
    const byUser = withRateLimit(handler, RATE_LIMITS.strict, { key: (req) => `user:${req.headers.get("x-user")}` });
    expect((await byUser(request({ "x-user": "a" }), ctx)).status).toBe(200);
    expect((await byUser(request({ "x-user": "a" }), ctx)).status).toBe(200);
    expect((await byUser(request({ "x-user": "a", "x-real-ip": "1.1.1.1" }), ctx)).status).toBe(429);
    expect((await byUser(request({ "x-user": "b" }), ctx)).status).toBe(200);
  });

  it("works on responses with read-only headers", async () => {
    const redirect = withRateLimit(async () => Response.redirect("http://localhost/elsewhere", 302), RATE_LIMITS.general);
    const res = await redirect(request(), ctx);
    expect(res.status).toBe(302);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("100");
  });

  it("does nothing when RATE_LIMIT_ENABLED=false", async () => {
    process.env.RATE_LIMIT_ENABLED = "false";
    for (let i = 0; i < 15; i++) expect((await limited(request(), ctx)).status).toBe(200);
    expect((await limited(request(), ctx)).headers.get("X-RateLimit-Limit")).toBeNull();
  });
});

describe("checkRateLimit", () => {
  describe("when Redis is down", () => {
    // Nothing listens on this port, so every command fails.
    const downClient = createRedisClient("redis://localhost:6390/15", { name: "redis:down-test" });
    afterAll(() => downClient.disconnect());

    it("still enforces the limit, per instance", async () => {
      setRateLimiter(new RedisRateLimiter(downClient, { keyPrefix: "rl:" }));
      expect((await checkRateLimit(request(), RATE_LIMITS.strict)).blocked).toBeNull();
      expect((await checkRateLimit(request(), RATE_LIMITS.strict)).blocked).toBeNull();
      const third = await checkRateLimit(request(), RATE_LIMITS.strict);
      expect(third.blocked?.status).toBe(429);
      expect(third.headers).toMatchObject({ "X-RateLimit-Limit": "2", "X-RateLimit-Remaining": "0" });
    });
  });

  describe("without IP headers", () => {
    const noIp = () => new Request("http://localhost/api/user/me");
    afterEach(() => vi.unstubAllEnvs());

    it("isn't counted outside production", async () => {
      vi.stubEnv("NODE_ENV", "development");
      for (let i = 0; i < 150; i++) {
        const check = await checkRateLimit(noIp(), RATE_LIMITS.general);
        expect(check.blocked).toBeNull();
        expect(check.headers).toEqual({});
      }
    });

    it("shares one limit in production", async () => {
      vi.stubEnv("NODE_ENV", "production");
      for (let i = 0; i < 100; i++) expect((await checkRateLimit(noIp(), RATE_LIMITS.general)).blocked).toBeNull();
      expect((await checkRateLimit(noIp(), RATE_LIMITS.general)).blocked?.status).toBe(429);
    });

    it("still counts a custom key (e.g. the signed-in user)", async () => {
      vi.stubEnv("NODE_ENV", "development");
      for (let i = 0; i < 2; i++) await checkRateLimit(noIp(), RATE_LIMITS.strict, "user:a");
      expect((await checkRateLimit(noIp(), RATE_LIMITS.strict, "user:a")).blocked?.status).toBe(429);
    });

    it("can't be bypassed in production by rotating X-Forwarded-For", async () => {
      vi.stubEnv("NODE_ENV", "production");
      const spoofed = (i: number) => new Request("http://x", { headers: { "x-forwarded-for": `6.6.6.${i}` } });
      for (let i = 0; i < 100; i++) expect((await checkRateLimit(spoofed(i), RATE_LIMITS.general)).blocked).toBeNull();
      expect((await checkRateLimit(spoofed(200), RATE_LIMITS.general)).blocked?.status).toBe(429);
    });

    it("leaves requests with an IP limited as before", async () => {
      vi.stubEnv("NODE_ENV", "development");
      for (let i = 0; i < 100; i++) await checkRateLimit(request(), RATE_LIMITS.general);
      expect((await checkRateLimit(request(), RATE_LIMITS.general)).blocked?.status).toBe(429);
    });
  });

  it("keeps policies apart for the same caller", async () => {
    for (let i = 0; i < 2; i++) await checkRateLimit(request(), RATE_LIMITS.strict);
    expect((await checkRateLimit(request(), RATE_LIMITS.strict)).blocked).not.toBeNull();
    expect((await checkRateLimit(request(), RATE_LIMITS.general)).blocked).toBeNull();
  });
});
