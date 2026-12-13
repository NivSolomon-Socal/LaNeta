import { afterEach, describe, expect, it } from "vitest";
import { allowedOrigins, corsHeaders, isPreflight, preflightResponse } from "./cors";

afterEach(() => {
  delete process.env.ALLOWED_ORIGINS;
});

const preflight = (origin: string | null, method = "OPTIONS") =>
  new Request("http://localhost/api/watchlist", {
    method,
    headers: {
      ...(origin && { origin }),
      "access-control-request-method": "PATCH",
      "access-control-request-headers": "authorization,content-type",
    },
  });

describe("allowedOrigins", () => {
  it("defaults to laneta-server's list", () => {
    const origins = allowedOrigins();
    expect(origins.has("http://localhost:3000")).toBe(true);
    expect(origins.has("https://app.laneta.ai")).toBe(true);
    expect(origins.has("https://evil.example")).toBe(false);
  });

  it("ALLOWED_ORIGINS replaces the list (comma separated, trimmed)", () => {
    process.env.ALLOWED_ORIGINS = " https://a.example , https://b.example ,";
    expect([...allowedOrigins()]).toEqual(["https://a.example", "https://b.example"]);
  });

  it("an empty ALLOWED_ORIGINS falls back to the defaults", () => {
    process.env.ALLOWED_ORIGINS = " , ";
    expect(allowedOrigins().has("https://app.laneta.ai")).toBe(true);
  });
});

describe("corsHeaders", () => {
  it("allows an allowed origin with credentials, and always varies on Origin", () => {
    expect(corsHeaders("https://app.laneta.ai")).toEqual({
      Vary: "Origin",
      "Access-Control-Allow-Origin": "https://app.laneta.ai",
      "Access-Control-Allow-Credentials": "true",
    });
  });

  it("sends no allow headers without an Origin (server to server) or for an unknown one", () => {
    expect(corsHeaders(null)).toEqual({ Vary: "Origin" });
    expect(corsHeaders("https://evil.example")).toEqual({ Vary: "Origin" });
  });
});

describe("preflight", () => {
  it("is an OPTIONS request that names the method it asks about", () => {
    expect(isPreflight(preflight("https://app.laneta.ai"))).toBe(true);
    expect(isPreflight(new Request("http://localhost/api/x", { method: "OPTIONS" }))).toBe(false);
    expect(isPreflight(preflight("https://app.laneta.ai", "GET"))).toBe(false);
  });

  it("204 with methods and headers for an allowed origin", () => {
    const res = preflightResponse(preflight("https://admin.laneta.ai"));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://admin.laneta.ai");
    expect(res.headers.get("access-control-allow-methods")).toContain("PATCH");
    expect(res.headers.get("access-control-allow-headers")).toContain("Authorization");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("403 and no allow header for an origin that isn't allowed, or none", async () => {
    for (const origin of ["https://evil.example", null]) {
      const res = preflightResponse(preflight(origin));
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(await res.json()).toEqual({ success: false, error: "Not allowed by CORS" });
    }
  });
});
