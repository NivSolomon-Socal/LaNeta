import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scope = { setTag: vi.fn(), setUser: vi.fn(), setContext: vi.fn() };
vi.mock("@sentry/nextjs", () => ({
  withScope: (callback: (s: typeof scope) => void) => callback(scope),
}));

const { reportError, withErrors } = await import("./errors");
const ctx = { params: Promise.resolve({}) };

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.clearAllMocks();
  log.mockRestore();
});

describe("reportError", () => {
  it("tags where and method, sets the user by id, and logs once", () => {
    const error = new Error("db down");

    reportError(error, { where: "user/me", method: "GET", userId: "u1", clerkId: "user_1" });

    expect(scope.setTag).toHaveBeenCalledWith("where", "user/me");
    expect(scope.setTag).toHaveBeenCalledWith("method", "GET");
    expect(scope.setUser).toHaveBeenCalledWith({ id: "u1" });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[user/me]", error, { clerkId: "user_1" });
    expect(scope.setContext).toHaveBeenCalledWith("details", { clerkId: "user_1" });
  });

  it("sets no user when there is no user id", () => {
    reportError(new Error("x"), { where: "health" });
    expect(scope.setUser).not.toHaveBeenCalled();
    expect(scope.setContext).not.toHaveBeenCalled();
  });
});

describe("withErrors", () => {
  it("passes a normal response through untouched", async () => {
    const handler = withErrors(async () => Response.json({ ok: true }, { status: 201 }), "x");

    const res = await handler(new Request("http://localhost/api/x"), ctx);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(log).not.toHaveBeenCalled();
  });

  it("answers a thrown error with a generic 500 and reports it", async () => {
    const error = new Error("secret database detail");
    const handler = withErrors(async () => {
      throw error;
    }, "health");

    const res = await handler(new Request("http://localhost/api/health"), ctx);

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ success: false, error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("secret");
    expect(log).toHaveBeenCalledWith("[health]", error);
    expect(scope.setTag).toHaveBeenCalledWith("method", "GET");
  });

  it("handles non-Error throws", async () => {
    const handler = withErrors(async () => {
      throw "plain string";
    }, "thing");

    const res = await handler(new Request("http://localhost/api/thing/u1?x=1", { method: "POST" }), ctx);

    expect(res.status).toBe(500);
    expect(log).toHaveBeenCalledWith("[thing]", "plain string");
    expect(scope.setTag).toHaveBeenCalledWith("where", "thing");
    expect(scope.setTag).toHaveBeenCalledWith("method", "POST");
  });

  it("rethrows Next.js redirect() and notFound() untouched instead of answering 500", async () => {
    const { redirect, notFound } = await import("next/navigation");
    const redirecting = withErrors(async () => redirect("/elsewhere"), "x");
    const missing = withErrors(async () => notFound(), "x");

    await expect(redirecting(new Request("http://localhost/api/x"), ctx)).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT"),
    });
    await expect(missing(new Request("http://localhost/api/x"), ctx)).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_HTTP_ERROR_FALLBACK;404"),
    });
    expect(log).not.toHaveBeenCalled();
  });
});
