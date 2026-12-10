import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKOFF_MS, createTremendousClient, errorMessage, isRetryableStatus, TremendousApiError } from "./client";
import { clearEnv, setEnv } from "./test-utils";

beforeEach(setEnv);
afterEach(() => {
  clearEnv();
  vi.restoreAllMocks();
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function setup(...responses: Array<Response | Error>) {
  const fetchMock = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  });
  const sleep = vi.fn(async (_ms: number) => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  return { fetchMock, sleep, client: createTremendousClient({ fetch: fetchMock as unknown as typeof fetch, sleep }) };
}

describe("isRetryableStatus", () => {
  it("retries network errors, 429 and 5xx; nothing else", () => {
    for (const status of [undefined, 429, 500, 502, 503, 504]) expect(isRetryableStatus(status)).toBe(true);
    for (const status of [400, 401, 402, 403, 404, 409, 422]) expect(isRetryableStatus(status)).toBe(false);
  });
});

describe("errorMessage", () => {
  it("reads the Tremendous shapes, else the status", () => {
    expect(errorMessage({ errors: { message: "bad" } }, 400)).toBe("bad");
    expect(errorMessage({ error: { message: "nested" } }, 400)).toBe("nested");
    expect(errorMessage({ error: "plain" }, 400)).toBe("plain");
    expect(errorMessage({ message: "top" }, 400)).toBe("top");
    expect(errorMessage(null, 503)).toBe("HTTP 503");
  });
});

describe("client", () => {
  it("sends the key, the base URL and a JSON body, and returns the parsed answer", async () => {
    const { client, fetchMock } = setup(json(200, { order: { id: "O1" } }));
    await expect(client.post("/orders", { a: 1 }, "t")).resolves.toEqual({ order: { id: "O1" } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://tremendous.test/api/v2/orders");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ a: 1 }));
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
  });

  it("GET sends no body", async () => {
    const { client, fetchMock } = setup(json(200, {}));
    await client.get("/orders/O1", "t");
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
  });

  it("retries a 502 and succeeds on the third attempt, waiting 0.5 s then 1 s", async () => {
    const { client, fetchMock, sleep } = setup(json(502, {}), json(502, {}), json(200, { ok: true }));
    await expect(client.get("/x", "t")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual(BACKOFF_MS);
  });

  it.each([400, 401, 402, 404, 409, 422])("does not retry a %i", async (status) => {
    const { client, fetchMock } = setup(json(status, { errors: { message: "nope" } }));
    await expect(client.post("/orders", {}, "t")).rejects.toMatchObject({ status, message: "nope" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up after three attempts on a persistent 503", async () => {
    const { client, fetchMock } = setup(json(503, {}), json(503, {}), json(503, {}));
    await expect(client.get("/x", "t")).rejects.toBeInstanceOf(TremendousApiError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("retries network errors, then gives up", async () => {
    const { client, fetchMock } = setup(new Error("ETIMEDOUT"), new Error("ETIMEDOUT"), new Error("ETIMEDOUT"));
    await expect(client.get("/x", "t")).rejects.toThrow("ETIMEDOUT");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("a missing setting is a 500 and nothing is sent", async () => {
    delete process.env.TREMENDOUS_API_KEY;
    const { client, fetchMock } = setup(json(200, {}));
    await expect(client.get("/x", "t")).rejects.toMatchObject({ statusCode: 500, message: expect.stringContaining("TREMENDOUS_API_KEY") });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("logs neither the key nor the response body", async () => {
    const { client } = setup(json(400, { errors: { message: "bad" }, secret: "recipient@example.com" }));
    await expect(client.get("/x", "t")).rejects.toThrow();
    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).not.toContain("recipient@example.com");
    expect(logged).not.toContain("test-key");
  });
});
