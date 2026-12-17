import { afterEach, describe, expect, it, vi } from "vitest";
import { sendOnce, sendWithRetry, waitAtMost } from "./retry";
import { isRetryableResendError, resendFailure, retryAfterMsFrom, type EmailSender, type OutgoingEmail, type SendOptions, type SendResult } from "./sender";

const email: OutgoingEmail = { from: "a@example.com", to: "b@example.com", subject: "Hi", html: "<p>Hi</p>" };

/** Answers each call with the next item of `results` (the last one repeats). */
function scriptedSender(results: (SendResult | Error | "hang")[]) {
  const calls: SendOptions[] = [];
  const sender: EmailSender = {
    send(_email, options = {}) {
      calls.push(options);
      const next = results[Math.min(calls.length - 1, results.length - 1)]!;
      if (next === "hang") return new Promise<SendResult>(() => {}); // ignores the abort signal
      if (next instanceof Error) return Promise.reject(next);
      return Promise.resolve(next);
    },
  };
  return { sender, calls };
}

const noSleep = { sleep: vi.fn(async () => {}) };

afterEach(() => {
  vi.restoreAllMocks();
  noSleep.sleep.mockClear();
});

describe("retry-after", () => {
  it("retryAfterMsFrom reads Resend's retry-after seconds as ms", () => {
    expect(retryAfterMsFrom({ "retry-after": "1" })).toBe(1_000);
    expect(retryAfterMsFrom({ "retry-after": " 2.5 " })).toBe(2_500);
    expect(retryAfterMsFrom({ "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" })).toBeUndefined();
    expect(retryAfterMsFrom({ "retry-after": "-1" })).toBeUndefined();
    expect(retryAfterMsFrom({})).toBeUndefined();
    expect(retryAfterMsFrom(null)).toBeUndefined();
  });

  it("resendFailure carries retryAfterMs only when Resend sent one", () => {
    const rateLimited = { message: "Too many requests", name: "rate_limit_exceeded", statusCode: 429 };
    expect(resendFailure(rateLimited, { "retry-after": "1" })).toEqual({ ok: false, error: "Too many requests", retryable: true, statusCode: 429, retryAfterMs: 1_000 });
    expect(resendFailure(rateLimited, null)).toEqual({ ok: false, error: "Too many requests", retryable: true, statusCode: 429 });
  });
});

describe("isRetryableResendError", () => {
  it("retries network errors, 5xx, rate limits and concurrent idempotent requests", () => {
    expect(isRetryableResendError({ name: "application_error", statusCode: null })).toBe(true);
    expect(isRetryableResendError({ name: "internal_server_error", statusCode: 500 })).toBe(true);
    expect(isRetryableResendError({ name: "application_error", statusCode: 503 })).toBe(true);
    expect(isRetryableResendError({ name: "rate_limit_exceeded", statusCode: 429 })).toBe(true);
    expect(isRetryableResendError({ name: "concurrent_idempotent_requests", statusCode: 409 })).toBe(true);
  });

  it("doesn't retry errors a retry can't fix", () => {
    for (const name of ["validation_error", "invalid_api_key", "invalid_from_address", "invalid_idempotent_request", "missing_required_field"]) {
      expect(isRetryableResendError({ name, statusCode: 422 })).toBe(false);
    }
    expect(isRetryableResendError({ name: "daily_quota_exceeded", statusCode: 429 })).toBe(false);
    expect(isRetryableResendError({ name: "monthly_quota_exceeded", statusCode: 429 })).toBe(false);
    expect(isRetryableResendError({ name: "application_error", statusCode: 400 })).toBe(false);
  });
});

describe("sendOnce", () => {
  it("passes the idempotency key and an abort signal", async () => {
    const { sender, calls } = scriptedSender([{ ok: true, id: "re_1" }]);
    expect(await sendOnce(sender, email, { idempotencyKey: "k" })).toEqual({ ok: true, id: "re_1" });
    expect(calls[0]!.idempotencyKey).toBe("k");
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0]!.signal!.aborted).toBe(false);
  });

  it("turns a thrown error into a retryable failure", async () => {
    const { sender } = scriptedSender([new Error("network down")]);
    expect(await sendOnce(sender, email)).toEqual({ ok: false, error: "network down", retryable: true });
  });

  it("gives up after the timeout and aborts the request, even if the sender ignores the signal", async () => {
    const { sender, calls } = scriptedSender(["hang"]);
    const result = await sendOnce(sender, email, { timeoutMs: 20 });
    expect(result).toEqual({ ok: false, error: "timed out after 20ms", retryable: true });
    expect(calls[0]!.signal!.aborted).toBe(true);
  });
});

describe("sendWithRetry", () => {
  it("sends once when the first attempt succeeds", async () => {
    const { sender, calls } = scriptedSender([{ ok: true, id: "re_1" }]);
    expect(await sendWithRetry(sender, email, { ...noSleep, idempotencyKey: "k" })).toEqual({ ok: true, id: "re_1", attempts: 1 });
    expect(calls).toHaveLength(1);
    expect(noSleep.sleep).not.toHaveBeenCalled();
  });

  it("retries retryable failures with the same idempotency key and backs off between attempts", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(Math, "random").mockReturnValue(0.5); // no jitter
    const { sender, calls } = scriptedSender([
      new Error("network down"),
      { ok: false, error: "rate limited", retryable: true },
      { ok: true, id: "re_3" },
    ]);

    const result = await sendWithRetry(sender, email, { ...noSleep, idempotencyKey: "welcome:u1" });

    expect(result).toEqual({ ok: true, id: "re_3", attempts: 3 });
    expect(calls.map((c) => c.idempotencyKey)).toEqual(["welcome:u1", "welcome:u1", "welcome:u1"]);
    expect(noSleep.sleep.mock.calls).toEqual([[1_000], [3_000]]);
  });

  it("stops at a failure that isn't retryable", async () => {
    const { sender, calls } = scriptedSender([{ ok: false, error: "Invalid `to` field" }]);
    expect(await sendWithRetry(sender, email, noSleep)).toEqual({ ok: false, error: "Invalid `to` field", attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it("returns the last failure after the last attempt", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sender, calls } = scriptedSender([{ ok: false, error: "Resend 503", retryable: true }]);
    expect(await sendWithRetry(sender, email, { ...noSleep, attempts: 4 })).toEqual({
      ok: false,
      error: "Resend 503",
      retryable: true,
      attempts: 4,
    });
    expect(calls).toHaveLength(4);
    expect(noSleep.sleep).toHaveBeenCalledTimes(3);
  });

  it("retries an attempt that timed out", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sender, calls } = scriptedSender(["hang", { ok: true, id: "re_2" }]);
    expect(await sendWithRetry(sender, email, { ...noSleep, attemptTimeoutMs: 20 })).toEqual({ ok: true, id: "re_2", attempts: 2 });
    expect(calls[0]!.signal!.aborted).toBe(true);
  });

  it("jitters the backoff by up to ±20%", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sender } = scriptedSender([{ ok: false, error: "x", retryable: true }]);
    vi.spyOn(Math, "random").mockReturnValue(0);
    await sendWithRetry(sender, email, { ...noSleep, attempts: 2, backoffMs: [1_000] });
    vi.spyOn(Math, "random").mockReturnValue(0.999999);
    await sendWithRetry(sender, email, { ...noSleep, attempts: 2, backoffMs: [1_000] });
    expect(noSleep.sleep.mock.calls).toEqual([[800], [1_200]]);
  });
});

describe("waitAtMost", () => {
  it("returns the value when it settles in time, the fallback otherwise", async () => {
    expect(await waitAtMost(Promise.resolve("done"), 50, "late")).toBe("done");
    expect(await waitAtMost(new Promise<string>(() => {}), 10, "late")).toBe("late");
  });
});
