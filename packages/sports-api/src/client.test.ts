import { describe, expect, it, vi } from "vitest";
import { createSportsApiClient, SportsApiError } from "./client";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function client(respond: (url: string, init?: RequestInit) => Response | Promise<Response>, timeoutMs?: number) {
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => respond(String(url), init));
  return { fetch, api: createSportsApiClient({ baseUrl: "https://sports.example/", apiKey: "k-123", fetch, timeoutMs }) };
}

async function caught(promise: Promise<unknown>): Promise<SportsApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SportsApiError);
    return error as SportsApiError;
  }
  throw new Error("expected the call to fail");
}

describe("createSportsApiClient", () => {
  it("sends the API key on every call and builds the URL", async () => {
    const { fetch, api } = client(() => json({ success: true, data: 1 }));
    expect(await api.get("/api/sports/list", { vendor: "caliente", search: undefined })).toEqual({ success: true, data: 1 });

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://sports.example/api/sports/list?vendor=caliente");
    expect(new Headers(init?.headers).get("x-api-key")).toBe("k-123");
  });

  it("escapes query values", async () => {
    const { fetch, api } = client(() => json({ success: true }));
    await api.get("/x", { search: "a&vendor=zinx" });
    expect(String(fetch.mock.calls[0]![0])).toBe("https://sports.example/x?search=a%26vendor%3Dzinx");
  });

  it.each([
    ["object error with source (details dropped)", json({ success: false, error: { message: "No sport data in response", source: "Caliente API", details: { params: { q: 1 } } } }, 400), 400, "No sport data in response", "Caliente API"],
    ["string error", json({ success: false, error: "mktSort query parameter is required" }, 400), 400, "mktSort query parameter is required", null],
    ["404 unknown event", json({ success: false, error: { message: "No event found for id 9" } }, 404), 404, "No event found for id 9", null],
    ["501 vendor not available", json({ success: false, error: { message: 'This endpoint is not available for vendor "zinx"' } }, 501), 501, 'This endpoint is not available for vendor "zinx"', null],
    ["an error without a message", json({}, 500), 500, "Sports service error (500)", null],
  ])("passes through %s", async (_name, response, status, message, source) => {
    const error = await caught(client(() => response).api.get("/x"));
    expect(error).toMatchObject({ status, message, source });
  });

  it.each([
    ["401 (our key was rejected)", json({ success: false, error: { message: "Invalid or missing API key" } }, 401), 502, "Sports service rejected the API key"],
    ["429 (our server hit the service's limit)", json({ success: false, error: { message: "Too many" } }, 429), 503, "Sports service is busy, try again shortly"],
    ["a non-JSON body", new Response("<html>bad gateway</html>", { status: 502 }), 502, "Invalid response from sports service"],
    ["200 without success: true", json({ data: 1 }), 502, "Invalid response from sports service"],
  ])("maps %s", async (_name, response, status, message) => {
    const error = await caught(client(() => response).api.get("/x"));
    expect(error).toMatchObject({ status, message });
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
