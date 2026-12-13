import { randomBytes, randomUUID } from "node:crypto";
import { Webhook } from "svix";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";
import { setEmailEnv } from "@/test/email";

/**
 * PostHog events sent by the user routes and the Clerk webhook: names and properties
 * (they must stay as laneta-server's so existing dashboards work), the fire-and-forget
 * behaviour, and the once-per-session login dedupe.
 */

// Real signup-email logic; the fake sender stands in for Resend.
vi.mock("@laneta/core/email", async (importOriginal) =>
  (await import("@/test/email")).withFakeSender(await importOriginal()));

const ph = vi.hoisted(() => ({
  capture: vi.fn(),
  identify: vi.fn(),
  alias: vi.fn(),
  captureException: vi.fn(),
  shutdown: vi.fn(),
}));
vi.mock("@laneta/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@laneta/analytics")>();
  return { ...actual, getAnalytics: () => actual.createAnalytics(ph) };
});

const redis = vi.hoisted(() => ({ claimed: new Set<string>(), down: false }));
vi.mock("@laneta/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@laneta/redis")>()),
  getSharedRedisClient: () =>
    redis.down
      ? null
      : {
          set: async (key: string) => {
            if (redis.claimed.has(key)) return null;
            redis.claimed.add(key);
            return "OK";
          },
        },
}));

const verifyToken = vi.fn();
const clerkUsers = new Map<string, Record<string, unknown>>();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
  createClerkClient: () => ({ users: { getUser: async (id: string) => clerkUsers.get(id) ?? { id } } }),
}));

const alerts = await import("./user/alerts/toggle/route");
const onboarding = await import("./user/onboarding/route");
const tracking = await import("./user/tracking/route");
const me = await import("./user/me/route");
const webhook = await import("./webhooks/clerk/route");

const SECRET = `whsec_${randomBytes(24).toString("base64")}`;

function req(url: string, method: string, body?: unknown, token = "valid"): Request {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const signIn = (clerkId: string) => verifyToken.mockResolvedValue({ sub: clerkId });
const events = () => ph.capture.mock.calls.map(([m]) => m);

/** A JWT-shaped token carrying a session id (the signature isn't checked: verifyToken is mocked). */
const tokenForSession = (sid: string) =>
  `h.${Buffer.from(JSON.stringify({ sid })).toString("base64url")}.s`;

function signed(payload: object): Request {
  const body = JSON.stringify(payload);
  const id = `msg_${randomUUID()}`;
  const timestamp = new Date();
  return new Request("http://localhost/api/webhooks/clerk", {
    method: "POST",
    headers: {
      "svix-id": id,
      "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "svix-signature": new Webhook(SECRET).sign(id, timestamp, body),
    },
    body,
  });
}

function setClerkUser(clerkId: string, unsafeMetadata: Record<string, unknown> = {}) {
  clerkUsers.set(clerkId, {
    id: clerkId,
    firstName: "Ana",
    lastName: "López",
    imageUrl: "https://img/a.png",
    primaryEmailAddressId: "em_1",
    emailAddresses: [{ id: "em_1", emailAddress: `${clerkId}@example.com`, verification: { status: "verified" } }],
    externalAccounts: [{ provider: "oauth_google" }],
    unsafeMetadata,
    lastSignInAt: null,
  });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.CLERK_WEBHOOK_SECRET = SECRET;
  setEmailEnv();
  verifyToken.mockReset();
  Object.values(ph).forEach((fn) => fn.mockReset());
  redis.claimed.clear();
  redis.down = false;
  clerkUsers.clear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("user routes", () => {
  it("alerts_toggled carries the new value", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    await alerts.POST(req("/api/user/alerts/toggle", "POST"), routeCtx);
    expect(events()).toEqual([{ distinctId: user.id, event: "alerts_toggled", properties: { alerts_enabled: false } }]);
  });

  it("onboarding_completed carries the answers, and nothing is sent for a rejected request", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    expect((await onboarding.POST(req("/api/user/onboarding", "POST", { phoneNumber: "bad" }), routeCtx)).status).toBe(400);
    expect(ph.capture).not.toHaveBeenCalled();

    const res = await onboarding.POST(
      req("/api/user/onboarding", "POST", {
        phoneNumber: "+52 1 55 1234 5678",
        timeToSpendMinutes: 90,
        alerts: true,
        existingAccounts: ["caliente"],
      }),
      routeCtx,
    );
    expect(res.status).toBe(200);
    expect(events()).toEqual([
      {
        distinctId: user.id,
        event: "onboarding_completed",
        properties: { amount_to_bet: 100, time_to_spend_minutes: 90, alerts_enabled: true, existing_accounts: ["caliente"] },
      },
    ]);
  });

  it("affiliate_tracking_saved carries the saved values, nulls for the rest", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    await tracking.PATCH(req("/api/user/tracking", "PATCH", { clickId: "c1", network: "n1" }), routeCtx);
    expect(events()).toEqual([
      { distinctId: user.id, event: "affiliate_tracking_saved", properties: { click_id: "c1", network: "n1", area: null } },
    ]);
  });

  it("user_profile_updated lists the changed fields and leaves personal values out", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    const res = await me.PATCH(req("/api/user/me", "PATCH", { phoneNumber: "+52 1 55 1234 5678", amountToBet: 250, alerts: false }), routeCtx);
    expect(res.status).toBe(200);
    const [event] = events();
    expect(event.event).toBe("user_profile_updated");
    expect(event.properties.changed_fields).toEqual(expect.arrayContaining(["phoneNumber", "amountToBet", "alerts"]));
    expect(event.properties).toMatchObject({ amount_to_bet: 250, alerts_enabled: false });
    expect(JSON.stringify(event)).not.toContain("5512345678");
  });

  it("an analytics failure never fails the request", async () => {
    ph.capture.mockImplementation(() => {
      throw new Error("posthog down");
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const user = await createTestUser();
    signIn(user.clerkId);
    expect((await alerts.POST(req("/api/user/alerts/toggle", "POST"), routeCtx)).status).toBe(200);
  });
});

describe("user_logged_in (GET /api/user/me)", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it("is sent once per session, with the subscription name", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    const token = tokenForSession("sess_1");
    await me.GET(req("/api/user/me", "GET", undefined, token), routeCtx);
    await me.GET(req("/api/user/me", "GET", undefined, token), routeCtx);
    await settle();
    expect(events()).toHaveLength(1);
    expect(events()[0]).toMatchObject({ distinctId: user.id, event: "user_logged_in", properties: { subscription: expect.any(String) } });

    await me.GET(req("/api/user/me", "GET", undefined, tokenForSession("sess_2")), routeCtx);
    await settle();
    expect(events()).toHaveLength(2);
  });

  it("is skipped without a session id or without Redis, and the response is still 200", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    expect((await me.GET(req("/api/user/me", "GET", undefined, "opaque"), routeCtx)).status).toBe(200);
    redis.down = true;
    expect((await me.GET(req("/api/user/me", "GET", undefined, tokenForSession("s")), routeCtx)).status).toBe(200);
    await settle();
    expect(ph.capture).not.toHaveBeenCalled();
  });
});

describe("signup and deletion", () => {
  const anon = "123e4567-e89b-12d3-a456-426614174000";

  it("user.created identifies, sends user_signed_up and aliases the landing page id", async () => {
    const clerkId = newClerkId();
    setClerkUser(clerkId, { ph_did: anon });
    const res = await webhook.POST(signed({ type: "user.created", data: { id: clerkId } }));
    expect(res.status).toBe(200);
    const row = await testDb.user.findFirstOrThrow({ where: { clerkId } });
    expect(ph.identify).toHaveBeenCalledWith(expect.objectContaining({ distinctId: row.id }));
    expect(events()).toEqual([{ distinctId: row.id, event: "user_signed_up", properties: { signup_method: "google" } }]);
    expect(ph.alias).toHaveBeenCalledWith({ distinctId: row.id, alias: anon });
  });

  it("a repeated delivery (user already exists) sends nothing", async () => {
    const clerkId = newClerkId();
    setClerkUser(clerkId);
    await webhook.POST(signed({ type: "user.created", data: { id: clerkId } }));
    ph.capture.mockClear();
    await webhook.POST(signed({ type: "user.created", data: { id: clerkId } }));
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it("does not alias an id that is not a UUID", async () => {
    const clerkId = newClerkId();
    setClerkUser(clerkId, { ph_did: "someone-elses-user-id" });
    await webhook.POST(signed({ type: "user.created", data: { id: clerkId } }));
    expect(ph.alias).not.toHaveBeenCalled();
  });

  it("GET /me creates the user when the webhook is late, and sends user_signed_up once", async () => {
    const clerkId = newClerkId();
    setClerkUser(clerkId);
    signIn(clerkId);
    await me.GET(req("/api/user/me", "GET"), routeCtx);
    const row = await testDb.user.findFirstOrThrow({ where: { clerkId } });
    expect(events()).toEqual([{ distinctId: row.id, event: "user_signed_up", properties: { signup_method: "google" } }]);

    ph.capture.mockClear();
    await webhook.POST(signed({ type: "user.created", data: { id: clerkId } }));
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it("user.deleted sends user_deleted, only when a user was deleted", async () => {
    const user = await createTestUser();
    await webhook.POST(signed({ type: "user.deleted", data: { id: user.clerkId, object: "user", deleted: true } }));
    expect(events()).toEqual([{ distinctId: user.id, event: "user_deleted", properties: {} }]);

    ph.capture.mockClear();
    await webhook.POST(signed({ type: "user.deleted", data: { id: user.clerkId, object: "user", deleted: true } }));
    expect(ph.capture).not.toHaveBeenCalled();
  });
});
