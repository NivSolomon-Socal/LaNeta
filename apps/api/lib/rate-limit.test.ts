import { createRedisClient, MemoryRateLimiter, RedisRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, clientIp, RATE_LIMITS, setRateLimiter, TOO_MANY_REQUESTS, withRateLimit } from "./rate-limit";

const ctx = { params: Promise.resolve({}) };

function request(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/user/me", { method: "PATCH", headers: { "x-real-ip": "203.0.113.7", ...headers } });
}

beforeEach(() => {
  delete process.env.RATE_LIMIT_ENABLED;
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(() => setRateLimiter(undefined));

describe("clientIp", () => {
  it("prefers X-Real-IP (set by the proxy)", () => {
    expect(clientIp(new Request("http://x", { headers: { "x-real-ip": " 1.1.1.1 ", "x-forwarded-for": "9.9.9.9" } }))).toBe("1.1.1.1");
  });

  it("otherwise uses the last X-Forwarded-For entry, never the client-supplied first one", () => {
    expect(clientIp(new Request("http://x", { headers: { "x-forwarded-for": "6.6.6.6, 10.0.0.1, 2.2.2.2" } }))).toBe("2.2.2.2");
  });

  it("falls back to 'unknown'", () => {
    expect(clientIp(new Request("http://x"))).toBe("unknown");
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
