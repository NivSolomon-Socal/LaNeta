import { MemoryRateLimiter } from "@laneta/redis";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter } from "@/lib/rate-limit";
import { config, isRateLimitExempt, proxy } from "./proxy";

const call = (path: string, ip = "203.0.113.9") =>
  proxy(new NextRequest(`http://localhost${path}`, { headers: { "x-real-ip": ip } }));

beforeEach(() => {
  delete process.env.RATE_LIMIT_ENABLED;
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(() => setRateLimiter(undefined));

describe("proxy: general rate limit", () => {
  it("runs on /api routes only", () => {
    expect(config.matcher).toBe("/api/:path*");
  });

  it.each(["/api/webhooks/clerk", "/api/webhooks/resend", "/api/webhooks/clerk/", "/api/health", "/api/health/"])(
    "never limits %s",
    (path) => expect(isRateLimitExempt(path)).toBe(true),
  );

  it.each(["/api/user/me", "/api/healthcheck", "/api/webhooksX", "/api/sports/list", "/api/webhooks", "/api/webhooks/anything", "/api/webhooks/clerkX"])("limits %s", (path) =>
    expect(isRateLimitExempt(path)).toBe(false),
  );

  it("allows 100 requests a minute per IP, then answers 429", async () => {
    for (let i = 0; i < 100; i++) {
      const res = await call("/api/user/me");
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1"); // continues to the route
    }
    const blocked = await call("/api/user/me");
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error).toBe("Too many requests, please try again later");

    expect((await call("/api/user/me", "198.51.100.2")).status).toBe(200); // another IP
  });

  // In production, like the worker on Railway's private network. (Outside production,
  // requests without an IP aren't counted at all; see rate-limit.test.ts.)
  describe("internal calls with X-API-Key (no X-Real-IP, like the worker on the private network)", () => {
    const KEY = "internal-test-key-0123456789";
    const internal = (key: string) =>
      proxy(new NextRequest("http://localhost/api/user/me", { headers: { "x-api-key": key } }));

    beforeEach(() => {
      process.env.INTERNAL_API_KEY = KEY;
      vi.stubEnv("NODE_ENV", "production");
    });
    afterEach(() => {
      delete process.env.INTERNAL_API_KEY;
      vi.unstubAllEnvs();
    });

    it("never limits a valid key, and doesn't count it", async () => {
      for (let i = 0; i < 150; i++) {
        const res = await internal(KEY);
        expect(res.headers.get("x-middleware-next")).toBe("1");
        expect(res.headers.get("X-RateLimit-Limit")).toBeNull();
      }
    });

    it("still limits a wrong key (all such calls share the 'unknown' bucket)", async () => {
      for (let i = 0; i < 100; i++) await internal("wrong-key");
      expect((await internal("wrong-key")).status).toBe(429);
    });

    it("still limits when INTERNAL_API_KEY isn't configured", async () => {
      delete process.env.INTERNAL_API_KEY;
      for (let i = 0; i < 100; i++) await internal(KEY);
      expect((await internal(KEY)).status).toBe(429);
    });
  });

  it("keeps webhooks and health open even after the limit is used up", async () => {
    for (let i = 0; i < 101; i++) await call("/api/user/me");
    const webhook = await call("/api/webhooks/clerk");
    expect(webhook.headers.get("x-middleware-next")).toBe("1");
    expect(webhook.headers.get("X-RateLimit-Limit")).toBeNull();
    expect((await call("/api/health")).headers.get("x-middleware-next")).toBe("1");
  });
});
