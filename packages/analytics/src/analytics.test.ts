import { describe, expect, it, vi } from "vitest";
import { claimOnce, createAnalytics, trackSignup, type PostHogLike } from "./index";

const fake = () =>
  ({
    capture: vi.fn(),
    identify: vi.fn(),
    alias: vi.fn(),
    captureException: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  }) satisfies PostHogLike;

describe("createAnalytics", () => {
  it("sends events with the distinct id", () => {
    const ph = fake();
    createAnalytics(ph).track("u1", "alerts_toggled", { alerts_enabled: true });
    expect(ph.capture).toHaveBeenCalledWith({ distinctId: "u1", event: "alerts_toggled", properties: { alerts_enabled: true } });
  });

  it("does nothing without a client", async () => {
    const a = createAnalytics(null);
    expect(a.enabled).toBe(false);
    a.track("u1", "alerts_toggled", { alerts_enabled: true });
    a.captureException(new Error("x"));
    await expect(a.shutdown()).resolves.toBeUndefined();
  });

  it("never throws when PostHog fails", () => {
    const ph = fake();
    ph.capture.mockImplementation(() => {
      throw new Error("boom");
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => createAnalytics(ph).track("u1", "alerts_toggled", { alerts_enabled: false })).not.toThrow();
  });

  it("wraps person properties in $set / $set_once", () => {
    const ph = fake();
    createAnalytics(ph).identify("u1", { a: 1 }, { b: 2 });
    expect(ph.identify).toHaveBeenCalledWith({ distinctId: "u1", properties: { $set: { a: 1 }, $set_once: { b: 2 } } });
  });

  it("passes exception context", () => {
    const ph = fake();
    const err = new Error("x");
    createAnalytics(ph).captureException(err, "u1", { path: "/p" });
    expect(ph.captureException).toHaveBeenCalledWith(err, { distinctId: "u1", properties: { path: "/p" } });
  });
});

describe("trackSignup", () => {
  const user = { id: "u1", email: "a@b.c", firstName: "A", lastName: null };
  const anon = "123e4567-e89b-12d3-a456-426614174000";

  it("identifies, tracks and aliases a UUID anonymous id", () => {
    const ph = fake();
    trackSignup(createAnalytics(ph), user, "google", anon);
    expect(ph.identify).toHaveBeenCalledOnce();
    expect(ph.capture).toHaveBeenCalledWith({ distinctId: "u1", event: "user_signed_up", properties: { signup_method: "google" } });
    expect(ph.alias).toHaveBeenCalledWith({ distinctId: "u1", alias: anon });
  });

  it.each([undefined, 42, "not-a-uuid", "u1"])("does not alias %s", (bad) => {
    const ph = fake();
    trackSignup(createAnalytics(ph), user, "email", bad);
    expect(ph.alias).not.toHaveBeenCalled();
  });
});

describe("claimOnce", () => {
  it("is true only when Redis sets the key", async () => {
    expect(await claimOnce({ set: async () => "OK" }, "k", 60)).toBe(true);
    expect(await claimOnce({ set: async () => null }, "k", 60)).toBe(false);
  });
  it("is false without Redis or when it fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await claimOnce(null, "k", 60)).toBe(false);
    expect(await claimOnce({ set: async () => Promise.reject(new Error("down")) }, "k", 60)).toBe(false);
  });
});
