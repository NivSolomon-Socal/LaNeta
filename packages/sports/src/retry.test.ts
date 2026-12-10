import { describe, expect, it } from "vitest";
import { isTimeout, isTransientStatus, retryAfterSeconds, retryDelayMs } from "./retry";

const options = { retries: 2, baseDelayMs: 100, maxDelayMs: 1000, random: () => 0.5 };

describe("retry helpers", () => {
  it("only 429, 502, 503 and 504 are transient", () => {
    expect([429, 502, 503, 504].every(isTransientStatus)).toBe(true);
    expect([200, 400, 401, 403, 404, 500, 501].some(isTransientStatus)).toBe(false);
  });
  it("a timeout or abort is recognised, other errors are not", () => {
    expect(isTimeout(new DOMException("t", "TimeoutError"))).toBe(true);
    expect(isTimeout(new DOMException("a", "AbortError"))).toBe(true);
    expect(isTimeout(new TypeError("fetch failed"))).toBe(false);
    expect(isTimeout("x")).toBe(false);
  });
  it("reads Retry-After as seconds or a date, ignores junk, caps at an hour", () => {
    const res = (value?: string) => new Response("", { headers: value ? { "retry-after": value } : {} });
    expect(retryAfterSeconds(res("7"))).toBe(7);
    expect(retryAfterSeconds(res(new Date(Date.now() + 5_000).toUTCString()))).toBeGreaterThan(0);
    expect(retryAfterSeconds(res("soon"))).toBeNull();
    expect(retryAfterSeconds(res("0"))).toBeNull();
    expect(retryAfterSeconds(res())).toBeNull();
    expect(retryAfterSeconds(res("99999"))).toBe(3600);
  });
  it("doubles the wait each retry with +-25% jitter, and prefers Retry-After", () => {
    expect([1, 2, 3].map((n) => retryDelayMs(n, options))).toEqual([100, 200, 400]);
    expect(retryDelayMs(1, { ...options, random: () => 0 })).toBe(75);
    expect(retryDelayMs(1, { ...options, random: () => 1 })).toBe(125);
    expect(retryDelayMs(3, options, 2)).toBe(2000);
  });
});
