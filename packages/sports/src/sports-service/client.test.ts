import { describe, expect, it, vi } from "vitest";
import { SportsError } from "../errors";
import { createSportsServiceClient } from "./client";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function client(respond: (url: string, init?: RequestInit) => Response | Promise<Response>, timeoutMs?: number) {
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => respond(String(url), init));
  return { fetch, api: createSportsServiceClient({ baseUrl: "https://sports.example/", apiKey: "k-123", fetch, timeoutMs }) };
}

async function caught(promise: Promise<unknown>): Promise<SportsError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SportsError);
    return error as SportsError;
  }
  throw new Error("expected the call to fail");
}

describe("createSportsServiceClient", () => {
  it("sends the API key on every call and builds the URL", async () => {
    const { fetch, api } = client(() => json({ success: true, data: 1 }));
    expect(await api.get("/api/sports/list", { vendor: "vendor-a", search: undefined })).toEqual({ success: true, data: 1 });

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://sports.example/api/sports/list?vendor=vendor-a");
    expect(new Headers(init?.headers).get("x-api-key")).toBe("k-123");
  });

  it("post sends a POST with the key and maps errors like get", async () => {
    const ok = client(() => json({ success: true, data: 1 }));
    expect(await ok.api.post("/api/top-events/populate", { vendor: "vendor-a" })).toEqual({ success: true, data: 1 });
    const [url, init] = ok.fetch.mock.calls[0]!;
    expect(url).toBe("https://sports.example/api/top-events/populate?vendor=vendor-a");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("x-api-key")).toBe("k-123");
    expect(await caught(client(() => json({ success: false }, 403)).api.post("/x"))).toMatchObject({ status: 502 });
  });

  it("escapes query values", async () => {
    const { fetch, api } = client(() => json({ success: true }));
    await api.get("/x", { search: "a&vendor=vendor-b" });
    expect(String(fetch.mock.calls[0]![0])).toBe("https://sports.example/x?search=a%26vendor%3Dvendor-b");
  });

  it.each([
    // [case, upstream response, our status, our message, logged source, logged upstream message]
    ["404 unknown event", json({ success: false, error: { message: "No event found for id 9" } }, 404), 404, "Not found", null, "No event found for id 9"],
    ["501 vendor not available", json({ success: false, error: { message: 'Not available for vendor "vendor-b"' } }, 501), 501, "This endpoint is not available for this vendor", null, 'Not available for vendor "vendor-b"'],
    ["400 with source (details dropped)", json({ success: false, error: { message: "No sport data in response", source: "Vendor A feed", details: { params: { q: 1 } } } }, 400), 502, "Sports service rejected the request", "Vendor A feed", "No sport data in response"],
    ["400 string error", json({ success: false, error: "mktSort query parameter is required" }, 400), 502, "Sports service rejected the request", null, "mktSort query parameter is required"],
    ["401 (our key was rejected)", json({ success: false, error: { message: "Invalid or missing API key" } }, 401), 502, "Sports service rejected the API key", null, "Invalid or missing API key"],
    ["403", json({ success: false, error: "Forbidden" }, 403), 502, "Sports service rejected the API key", null, "Forbidden"],
    ["500", json({ success: false, error: { message: "Vendor A timed out", source: "Vendor A feed" } }, 500), 502, "Invalid response from sports service", "Vendor A feed", "Vendor A timed out"],
    ["an error without a message", json({}, 500), 502, "Invalid response from sports service", null, null],
    ["200 without success: true", json({ data: 1, error: "Vendor A said no" }), 502, "Invalid response from sports service", null, "Vendor A said no"],
  ])("maps %s to our own status and message; upstream details stay in the error for logs", async (_name, response, status, message, source, upstreamMessage) => {
    const error = await caught(client(() => response).api.get("/x"));
    expect(error).toMatchObject({ status, message, source, upstreamMessage, upstreamStatus: response.status });
  });

  it("maps a non-JSON body to 502", async () => {
    const error = await caught(client(() => new Response("<html>bad gateway</html>", { status: 502 })).api.get("/x"));
    expect(error).toMatchObject({ status: 502, message: "Invalid response from sports service", upstreamStatus: 502 });
  });

  it.each([
    ["429 with Retry-After seconds", 429, { "retry-after": "12" }, 503, "Sports service is busy, try again shortly", 12],
    ["429 without Retry-After", 429, {}, 503, "Sports service is busy, try again shortly", 30],
    ["429 with an absurd Retry-After (capped)", 429, { "retry-after": "999999" }, 503, "Sports service is busy, try again shortly", 3600],
    ["429 with an unreadable Retry-After", 429, { "retry-after": "soon" }, 503, "Sports service is busy, try again shortly", 30],
    ["503 with Retry-After", 503, { "retry-after": "5" }, 503, "Sports service is unavailable, try again shortly", 5],
  ])("%s → 503 with retryAfter", async (_name, upstream, headers, status, message, retryAfter) => {
    const response = new Response(JSON.stringify({ success: false, error: "Too many" }), { status: upstream, headers });
    const error = await caught(client(() => response).api.get("/x"));
    expect(error).toMatchObject({ status, message, retryAfter });
  });

  it("429 with Retry-After as an HTTP date", async () => {
    const date = new Date(Date.now() + 20_000).toUTCString();
    const response = new Response("{}", { status: 429, headers: { "retry-after": date } });
    const error = await caught(client(() => response).api.get("/x"));
    expect(error.retryAfter).toBeGreaterThanOrEqual(19);
    expect(error.retryAfter).toBeLessThanOrEqual(21);
  });

  it("503 when the service can't be reached", async () => {
    const error = await caught(client(() => Promise.reject(new TypeError("fetch failed"))).api.get("/x"));
    expect(error).toMatchObject({ status: 503, message: "Sports service is not responding" });
  });

  it("503 after the timeout", async () => {
    const hanging = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    const started = Date.now();
    const error = await caught(client(hanging, 50).api.get("/x"));
    expect(error.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("a per-call timeout overrides the default", async () => {
    const { fetch, api } = client(() => json({ success: true }), 50);
    await api.get("/x", {}, { timeoutMs: 30_000 });
    expect(fetch.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("createSportsServiceClient: more upstream cases", () => {
  it("strips every trailing slash from the base URL and asks for JSON", async () => {
    const fetch = vi.fn(async () => json({ success: true }));
    await createSportsServiceClient({ baseUrl: "https://sports.example///", apiKey: "k", fetch }).get("/api/sports/list");
    const [url, init] = fetch.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://sports.example/api/sports/list");
    expect(new Headers(init.headers).get("accept")).toBe("application/json");
  });

  it("sends no query string when every value is undefined", async () => {
    const { fetch, api } = client(() => json({ success: true }));
    await api.get("/x", { vendor: undefined });
    expect(fetch.mock.calls[0]![0]).toBe("https://sports.example/x");
  });

  it.each([
    ["422", 422, 502, "Sports service rejected the request"],
    ["409", 409, 502, "Sports service rejected the request"],
    ["502", 502, 502, "Invalid response from sports service"],
    ["504", 504, 502, "Invalid response from sports service"],
  ])("maps upstream %s to our %s", async (_name, upstream, status, message) => {
    const error = await caught(client(() => json({ success: false, error: { message: "Vendor A broke" } }, upstream)).api.get("/x"));
    expect(error).toMatchObject({ status, message, upstreamStatus: upstream, upstreamMessage: "Vendor A broke", retryAfter: null });
  });

  it("only 429 and 503 carry retryAfter (a 404 with Retry-After doesn't)", async () => {
    const response = new Response(JSON.stringify({ success: false, error: "gone" }), { status: 404, headers: { "retry-after": "10" } });
    const error = await caught(client(() => response).api.get("/x"));
    expect(error).toMatchObject({ status: 404, retryAfter: null });
  });

  it.each([
    ["0 seconds", "0"],
    ["an HTTP date in the past", new Date(Date.now() - 60_000).toUTCString()],
    ["a negative number", "-5"],
  ])("Retry-After of %s falls back to 30", async (_name, header) => {
    const response = new Response("{}", { status: 503, headers: { "retry-after": header } });
    expect((await caught(client(() => response).api.get("/x"))).retryAfter).toBe(30);
  });

  it("an empty body is an invalid response (502)", async () => {
    const error = await caught(client(() => new Response("", { status: 200 })).api.get("/x"));
    expect(error).toMatchObject({ status: 502, message: "Invalid response from sports service", upstreamStatus: 200 });
  });

  it("a JSON null body is an invalid response (502)", async () => {
    const error = await caught(client(() => json(null)).api.get("/x"));
    expect(error).toMatchObject({ status: 502, message: "Invalid response from sports service", upstreamMessage: null });
  });

  it("an error object with non-string fields logs nothing from them", async () => {
    const error = await caught(client(() => json({ success: false, error: { message: 42, source: { a: 1 } } }, 400)).api.get("/x"));
    expect(error).toMatchObject({ status: 502, message: "Sports service rejected the request", source: null, upstreamMessage: null });
  });
});
