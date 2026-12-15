import { afterEach, describe, expect, it, vi } from "vitest";
import {
  capText,
  claimOnce,
  createAnalytics,
  daysSince,
  deletePostHogPerson,
  excerpt,
  forgetUser,
  identifyUser,
  onceEvery,
  trackSignup,
  userContext,
  type PostHogLike,
} from "./index";

const fake = () =>
  ({
    capture: vi.fn(),
    identify: vi.fn(),
    alias: vi.fn(),
    captureException: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  }) satisfies PostHogLike;

const maria = {
  id: "u1",
  email: "maria@example.com",
  firstName: "María",
  lastName: "López",
  role: "user",
  createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 - 1000),
  onboardingCompleted: true,
  subscription: { name: "free" },
};

afterEach(() => vi.restoreAllMocks());

describe("userContext", () => {
  it("names the user on every event", () => {
    expect(userContext(maria, "api")).toEqual({
      user_id: "u1",
      user_email: "maria@example.com",
      user_full_name: "María López",
      user_role: "user",
      user_subscription: "free",
      user_signup_method: null,
      days_since_signup: 3,
      onboarding_completed: true,
      market: "mx",
      platform: "server",
      server_app: "api",
    });
  });

  it("leaves unknown fields null and an empty name null", () => {
    const ctx = userContext({ id: "u2", email: "x@y.z", firstName: " ", lastName: "" }, "worker");
    expect(ctx).toMatchObject({ user_full_name: null, user_role: null, user_subscription: null, days_since_signup: null, server_app: "worker" });
  });

  it("counts a user with no plan as free", () => {
    expect(userContext({ ...maria, subscription: null }, "api").user_subscription).toBe("free");
  });
});

describe("createAnalytics", () => {
  it("trackUser sends under the user's id with the common properties", () => {
    const ph = fake();
    createAnalytics(ph).trackUser(maria, "alerts_toggled", {
      alerts_enabled_from: true,
      alerts_enabled_to: false,
      source: "settings",
    });
    const [message] = ph.capture.mock.calls[0]!;
    expect(message.distinctId).toBe("u1");
    expect(message.event).toBe("alerts_toggled");
    expect(message.properties).toMatchObject({
      user_id: "u1",
      user_email: "maria@example.com",
      user_full_name: "María López",
      alerts_enabled_from: true,
      alerts_enabled_to: false,
    });
  });

  it("trackAdmin names the admin and the target user", () => {
    const ph = fake();
    const admin = { id: "a1", email: "admin@example.com", role: "admin" };
    createAnalytics(ph).trackAdmin(admin, { id: "u1", email: "maria@example.com" }, "admin_user_banned", {});
    expect(ph.capture.mock.calls[0]![0]).toMatchObject({
      distinctId: "a1",
      event: "admin_user_banned",
      properties: { user_email: "admin@example.com", user_role: "admin", target_user_id: "u1", target_user_email: "maria@example.com" },
    });
  });

  it("trackAdmin with the internal API key has no person", () => {
    const ph = fake();
    createAnalytics(ph).trackAdmin(null, null, "admin_dashboard_viewed", {});
    expect(ph.capture.mock.calls[0]![0]).toMatchObject({
      distinctId: "internal-api-key",
      properties: { user_email: null, user_role: "internal", target_user_id: null },
    });
  });

  it("does nothing without a client", async () => {
    const a = createAnalytics(null);
    expect(a.enabled).toBe(false);
    a.trackUser(maria, "subscription_viewed", { plan_name: "free", plan_type: null });
    a.captureException(new Error("x"));
    await expect(a.shutdown()).resolves.toBeUndefined();
  });

  it("never throws when PostHog fails", () => {
    const ph = fake();
    ph.capture.mockImplementation(() => {
      throw new Error("boom");
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => createAnalytics(ph).trackUser(maria, "subscription_viewed", { plan_name: null, plan_type: null })).not.toThrow();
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

describe("identifyUser", () => {
  it("sets the current profile values", () => {
    const ph = fake();
    identifyUser(createAnalytics(ph), { ...maria, isBanned: false, timeZone: "America/Mexico_City", preferences: { alerts: true, weeklyDigest: false } });
    expect(ph.identify.mock.calls[0]![0].properties.$set).toMatchObject({
      email: "maria@example.com",
      name: "María López",
      subscription: "free",
      is_banned: false,
      time_zone: "America/Mexico_City",
      alerts_enabled: true,
      weekly_digest: false,
    });
  });
});

describe("trackSignup", () => {
  const user = { id: "u1", email: "a@b.c", firstName: "A", lastName: null };
  const anon = "123e4567-e89b-12d3-a456-426614174000";

  it("identifies, tracks and aliases a UUID anonymous id", () => {
    const ph = fake();
    trackSignup(createAnalytics(ph), user, { signupMethod: "google", createdVia: "webhook", referralCode: "ABC" }, anon);
    expect(ph.identify).toHaveBeenCalledTimes(2);
    expect(ph.identify.mock.calls[1]![0].properties.$set_once).toMatchObject({ email: "a@b.c", signup_method: "google" });
    expect(ph.capture.mock.calls[0]![0]).toMatchObject({
      distinctId: "u1",
      event: "user_signed_up",
      properties: {
        user_email: "a@b.c",
        user_signup_method: "google",
        signup_method: "google",
        referral_code: "ABC",
        created_via: "webhook",
        linked_existing: false,
      },
    });
    expect(ph.alias).toHaveBeenCalledWith({ distinctId: "u1", alias: anon });
  });

  it.each([undefined, 42, "not-a-uuid", "u1"])("does not alias %s", (bad) => {
    const ph = fake();
    trackSignup(createAnalytics(ph), user, { signupMethod: "email", createdVia: "me_fallback" }, bad);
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

describe("onceEvery", () => {
  it("sends once per key and window", async () => {
    const seen = new Set<string>();
    const client = { set: async (key: string) => (seen.has(key) ? null : (seen.add(key), "OK")) };
    const send = vi.fn();
    onceEvery(client, "event_odds_viewed:u1:e1", send);
    onceEvery(client, "event_odds_viewed:u1:e1", send);
    onceEvery(client, "event_odds_viewed:u1:e2", send);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(send).toHaveBeenCalledTimes(2);
    expect([...seen]).toContain("posthog:once:event_odds_viewed:u1:e1");
  });
});

describe("text helpers", () => {
  it("caps text and builds excerpts", () => {
    expect(capText("a".repeat(600))).toHaveLength(500);
    expect(excerpt("b".repeat(150))).toHaveLength(100);
    expect(capText(null)).toBe("");
    expect(daysSince(null)).toBeNull();
  });
});

describe("deletePostHogPerson", () => {
  it("does nothing without a personal key and project", async () => {
    const f = vi.fn();
    expect(await deletePostHogPerson("u1", { personalApiKey: "", projectId: "", fetch: f })).toBe("not_configured");
    expect(f).not.toHaveBeenCalled();
  });

  it("deletes the person and their events", async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    const result = await deletePostHogPerson("u1", { personalApiKey: "phx_k", projectId: "12", appHost: "https://eu.posthog.com/", fetch: f });
    expect(result).toBe("deleted");
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://eu.posthog.com/api/projects/12/persons/bulk_delete/");
    expect(JSON.parse(init.body)).toEqual({ distinct_ids: ["u1"], delete_events: true });
    expect(init.headers.authorization).toBe("Bearer phx_k");
  });

  it("reports failure without throwing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = vi.fn().mockRejectedValue(new Error("down"));
    expect(await deletePostHogPerson("u1", { personalApiKey: "k", projectId: "1", fetch: f })).toBe("failed");
  });
});

describe("forgetUser", () => {
  it("erases the person and keeps only an anonymous person_deleted", async () => {
    const ph = fake();
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    const result = await forgetUser(createAnalytics(ph), maria, "admin", { personalApiKey: "k", projectId: "1", fetch: f });
    expect(result).toBe("deleted");
    const [message] = ph.capture.mock.calls[0]!;
    expect(message).toMatchObject({ distinctId: "laneta-system", event: "person_deleted", properties: { user_id: "u1", deleted_by: "admin" } });
    expect(JSON.stringify(message)).not.toContain("maria@example.com");
  });

  it("sends user_deleted under the user when deletion isn't configured", async () => {
    const ph = fake();
    expect(await forgetUser(createAnalytics(ph), maria, "user", { personalApiKey: "", projectId: "" })).toBe("not_configured");
    expect(ph.capture.mock.calls[0]![0]).toMatchObject({
      distinctId: "u1",
      event: "user_deleted",
      properties: { user_email: "maria@example.com", deleted_by: "user", days_since_signup: 3 },
    });
  });
});
