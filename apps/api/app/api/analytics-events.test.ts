import { randomBytes, randomUUID } from "node:crypto";
import { Webhook } from "svix";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";
import { setEmailEnv } from "@/test/email";

/**
 * PostHog events sent by the API (docs/posthog/event-catalog.md): every event names its
 * user (user_id, user_email, …) and the item it acted on; changes carry old and new
 * values; admin events name the admin and the target user. Also the fire-and-forget
 * behaviour, the once-per-session login dedupe and the friction events from withAuth.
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
const watchlist = await import("./watchlist/route");
const watchlistItem = await import("./watchlist/[eventId]/[selectionName]/route");
const adminBan = await import("./admin/users/[id]/ban/route");
const adminRole = await import("./admin/users/[id]/role/route");
const adminPreferences = await import("./admin/users/[id]/preferences/route");
const resendWebhook = await import("./webhooks/resend/route");
const { trackCommentEvent } = await import("@/lib/comment-effects");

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
const named = (name: string) => events().filter((m) => m.event === name);
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const ctxWith = (params: Record<string, string>) => ({ params: Promise.resolve(params) });
const later = () => new Date(Date.now() + 2 * 86_400_000).toISOString();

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

describe("every event names its user", () => {
  it("adds user_id, user_email, name, role and plan", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    await alerts.POST(req("/api/user/alerts/toggle", "POST"), routeCtx);
    const [event] = named("alerts_toggled");
    expect(event).toMatchObject({
      distinctId: user.id,
      properties: {
        user_id: user.id,
        user_email: user.email,
        user_role: "user",
        market: "mx",
        platform: "server",
        server_app: "api",
      },
    });
    expect(event!.properties).toHaveProperty("user_full_name");
    expect(event!.properties).toHaveProperty("days_since_signup", 0);
  });
});

describe("user routes", () => {
  it("alerts_toggled carries the old and new value", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    await alerts.POST(req("/api/user/alerts/toggle", "POST"), routeCtx);
    expect(named("alerts_toggled")[0]!.properties).toMatchObject({ alerts_enabled_from: true, alerts_enabled_to: false, source: "settings" });
  });

  it("onboarding_completed carries every answer; a rejected request sends onboarding_failed", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    expect((await onboarding.POST(req("/api/user/onboarding", "POST", { phoneNumber: "bad" }), routeCtx)).status).toBe(400);
    expect(named("onboarding_failed")[0]!.properties).toMatchObject({ user_email: user.email, reason: "validation" });
    expect(named("onboarding_completed")).toHaveLength(0);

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
    expect(named("onboarding_completed")[0]).toMatchObject({
      distinctId: user.id,
      properties: {
        user_email: user.email,
        onboarding_completed: true,
        amount_to_bet: 100,
        time_to_spend_minutes: 90,
        alerts_enabled: true,
        existing_accounts: ["caliente"],
        phone_set: true,
      },
    });
  });

  it("affiliate_tracking_saved carries the saved values; a different later click is affiliate_tracking_ignored", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    await tracking.PATCH(req("/api/user/tracking", "PATCH", { clickId: "c1", network: "n1" }), routeCtx);
    expect(named("affiliate_tracking_saved")[0]!.properties).toMatchObject({ user_email: user.email, click_id: "c1", network: "n1", area: null });

    await tracking.PATCH(req("/api/user/tracking", "PATCH", { clickId: "c2" }), routeCtx);
    expect(named("affiliate_tracking_ignored")[0]!.properties).toMatchObject({ click_id_existing: "c1", click_id_new: "c2" });
  });

  it("user_profile_updated has each changed field with its old and new value", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    const res = await me.PATCH(req("/api/user/me", "PATCH", { phoneNumber: "+52 1 55 1234 5678", amountToBet: 250, alerts: false }), routeCtx);
    expect(res.status).toBe(200);
    const [event] = named("user_profile_updated");
    expect(event!.properties.user_email).toBe(user.email);
    expect(event!.properties.changed_fields).toEqual(expect.arrayContaining(["phone", "amount_to_bet", "alerts"]));
    expect(event!.properties.changes).toMatchObject({ amount_to_bet: { to: 250 }, alerts: { from: true, to: false } });
    expect(ph.identify).toHaveBeenCalledWith(expect.objectContaining({ distinctId: user.id }));
  });

  it("a rejected profile update sends user_profile_update_failed", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    expect((await me.PATCH(req("/api/user/me", "PATCH", { amountToBet: -1 }), routeCtx)).status).toBe(400);
    expect(named("user_profile_update_failed")[0]!.properties).toMatchObject({ user_email: user.email, fields: ["amountToBet"] });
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

describe("watchlist", () => {
  const item = { eventId: "ev_1", eventName: "América vs Chivas", sportCode: "FOOT", selectionName: "América", currentOdds: 2.1 };

  it("watchlist_item_added names the match, selection and odds", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    const res = await watchlist.POST(req("/api/watchlist", "POST", { ...item, targetOdds: 2.4, startTime: later() }), routeCtx);
    expect(res.status).toBe(201);
    expect(named("watchlist_item_added")[0]).toMatchObject({
      distinctId: user.id,
      properties: {
        user_email: user.email,
        event_id: "ev_1",
        event_name: "América vs Chivas",
        sport_code: "FOOT",
        selection_name: "América",
        current_odds: 2.1,
        target_odds: 2.4,
        was_already_watched: false,
        watchlist_size_after: 1,
      },
    });
  });

  it("a refused add sends watchlist_item_add_failed with the reason", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    const past = new Date(Date.now() - 60_000).toISOString();
    expect((await watchlist.POST(req("/api/watchlist", "POST", { ...item, startTime: past }), routeCtx)).status).toBe(400);
    expect(named("watchlist_item_add_failed")[0]!.properties).toMatchObject({
      user_email: user.email,
      event_name: "América vs Chivas",
      reason: "already_started",
    });
  });

  it("target odds set, updated and cleared; removal names the item", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    await watchlist.POST(req("/api/watchlist", "POST", { ...item, startTime: later() }), routeCtx);
    const ctx = ctxWith({ eventId: "ev_1", selectionName: "América" });
    const target = (targetOdds: number | null) => watchlistItem.PATCH(req("/api/watchlist/ev_1/Am%C3%A9rica", "PATCH", { targetOdds }), ctx);
    await target(2.5);
    await target(3);
    await target(null);
    expect(named("watchlist_target_odds_set")[0]!.properties).toMatchObject({ selection_name: "América", target_odds_to: 2.5 });
    expect(named("watchlist_target_odds_updated")[0]!.properties).toMatchObject({ target_odds_from: 2.5, target_odds_to: 3 });
    expect(named("watchlist_target_odds_cleared")[0]!.properties).toMatchObject({ target_odds_from: 3 });

    await watchlistItem.DELETE(req("/api/watchlist/ev_1/Am%C3%A9rica", "DELETE"), ctx);
    expect(named("watchlist_item_removed")[0]!.properties).toMatchObject({
      user_email: user.email,
      event_name: "América vs Chivas",
      selection_name: "América",
      odds_when_added: 2.1,
      watchlist_size_after: 0,
    });
    await watchlistItem.DELETE(req("/api/watchlist/ev_1/Am%C3%A9rica", "DELETE"), ctx);
    expect(named("watchlist_item_remove_failed")).toHaveLength(1);
  });

  it("watchlist_viewed is sent once per user every 10 minutes", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    await watchlist.GET(req("/api/watchlist", "GET"), routeCtx);
    await watchlist.GET(req("/api/watchlist", "GET"), routeCtx);
    await settle();
    expect(named("watchlist_viewed")).toHaveLength(1);
    expect(named("watchlist_viewed")[0]!.properties).toMatchObject({ user_email: user.email, items_count: 0 });
  });
});

describe("comments", () => {
  it("comment_liked names the comment and its author, and tells the author", async () => {
    const author = await createTestUser();
    const fan = await createTestUser();
    await trackCommentEvent(fan.id, "comment_liked", {
      comment_id: "c1",
      event_id: "ev_1",
      liked: true,
      comment_author_id: author.id,
      content: "¡Vamos América!",
      likes_after: 1,
    });
    expect(named("comment_liked")[0]).toMatchObject({
      distinctId: fan.id,
      properties: {
        user_email: fan.email,
        comment_id: "c1",
        comment_author_id: author.id,
        comment_author_email: author.email,
        comment_excerpt: "¡Vamos América!",
        likes_after: 1,
      },
    });
    expect(named("comment_like_received")[0]).toMatchObject({
      distinctId: author.id,
      properties: { user_email: author.email, comment_id: "c1", liked_by_user_id: fan.id, liked_by_email: fan.email },
    });
  });

  it("an unlike is comment_unliked; a like on your own comment notifies nobody", async () => {
    const user = await createTestUser();
    const facts = { comment_id: "c1", event_id: "ev_1", comment_author_id: user.id, content: "x", likes_after: 0 };
    await trackCommentEvent(user.id, "comment_liked", { ...facts, liked: false });
    await trackCommentEvent(user.id, "comment_liked", { ...facts, liked: true });
    expect(named("comment_unliked")).toHaveLength(1);
    expect(named("comment_like_received")).toHaveLength(0);
  });

  it("a reply sends comment_posted with the text and comment_reply_received to the parent's author", async () => {
    const author = await createTestUser();
    const replier = await createTestUser();
    await trackCommentEvent(replier.id, "comment_posted", {
      comment_id: "c2",
      event_id: "ev_1",
      event_name: "América vs Chivas",
      content: "No creo",
      is_reply: true,
      parent_comment_id: "c1",
      parent_author_id: author.id,
    });
    expect(named("comment_posted")[0]!.properties).toMatchObject({
      user_email: replier.email,
      content: "No creo",
      parent_author_email: author.email,
    });
    expect(named("comment_reply_received")[0]).toMatchObject({
      distinctId: author.id,
      properties: { replied_by_email: replier.email, reply_comment_id: "c2" },
    });
  });
});

describe("admin actions", () => {
  it("admin_user_banned names the admin and the banned user", async () => {
    const admin = await createTestUser({ role: "admin" });
    const target = await createTestUser();
    signIn(admin.clerkId);
    const res = await adminBan.PATCH(req(`/api/admin/users/${target.id}/ban`, "PATCH", { isBanned: true }), ctxWith({ id: target.id }));
    expect(res.status).toBe(200);
    expect(named("admin_user_banned")[0]).toMatchObject({
      distinctId: admin.id,
      properties: { user_email: admin.email, user_role: "admin", target_user_id: target.id, target_user_email: target.email },
    });
  });

  it("admin_user_role_changed has the old and new role", async () => {
    const superadmin = await createTestUser({ role: "superadmin" });
    const target = await createTestUser();
    signIn(superadmin.clerkId);
    await adminRole.PATCH(req(`/api/admin/users/${target.id}/role`, "PATCH", { role: "admin" }), ctxWith({ id: target.id }));
    expect(named("admin_user_role_changed")[0]!.properties).toMatchObject({
      target_user_email: target.email,
      role_from: "user",
      role_to: "admin",
    });
  });
});

describe("email webhook (Resend)", () => {
  const resendSigned = (payload: object) => {
    const body = JSON.stringify(payload);
    const id = `msg_${randomUUID()}`;
    const timestamp = new Date();
    return new Request("http://localhost/api/webhooks/resend", {
      method: "POST",
      headers: {
        "svix-id": id,
        "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
        "svix-signature": new Webhook(SECRET).sign(id, timestamp, body),
      },
      body,
    });
  };

  it("email_opened and email_delivery_delayed are sent under the recipient, naming the email", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    redis.down = true; // webhook dedup without Redis handles every delivery
    const user = await createTestUser();
    const resendId = `re_${randomUUID()}`;
    await testDb.emailLog.create({ data: { userId: user.id, subject: "Partidos calientes", status: "sent", resendMessageId: resendId } });

    expect((await resendWebhook.POST(resendSigned({ type: "email.delivery_delayed", data: { email_id: resendId } }))).status).toBe(200);
    expect((await resendWebhook.POST(resendSigned({ type: "email.opened", created_at: new Date().toISOString(), data: { email_id: resendId } }))).status).toBe(200);
    await settle();
    for (const name of ["email_delivery_delayed", "email_opened"]) {
      expect(named(name)[0]).toMatchObject({
        distinctId: user.id,
        properties: { user_email: user.email, to_email: user.email, subject: "Partidos calientes", resend_id: resendId },
      });
    }
  });
});

describe("user_unsuppressed", () => {
  it("is sent under the user when an admin turns their alerts back on, naming the admin", async () => {
    const admin = await createTestUser({ role: "admin" });
    const target = await createTestUser();
    await testDb.userPreferences.upsert({ where: { userId: target.id }, update: { alerts: false }, create: { userId: target.id, alerts: false } });
    signIn(admin.clerkId);
    const ctx = ctxWith({ id: target.id });
    const res = await adminPreferences.PATCH(req(`/api/admin/users/${target.id}/preferences`, "PATCH", { alerts: true }), ctx);
    expect(res.status).toBe(200);
    expect(named("admin_user_preferences_changed")[0]!.properties).toMatchObject({ changes: { alerts: { from: false, to: true } } });
    expect(named("user_unsuppressed")[0]).toMatchObject({
      distinctId: target.id,
      properties: { user_email: target.email, reason: "admin", by_user_id: admin.id, by_email: admin.email },
    });

    // Turning them off again is not an unsuppress.
    await adminPreferences.PATCH(req(`/api/admin/users/${target.id}/preferences`, "PATCH", { alerts: false }), ctx);
    expect(named("user_unsuppressed")).toHaveLength(1);
  });
});

describe("friction events (withAuth)", () => {
  it("a 400 sends validation_failed with the route and message", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    await watchlist.POST(req("/api/watchlist", "POST", { eventId: "x" }), routeCtx);
    await settle();
    expect(named("validation_failed")[0]!.properties).toMatchObject({ user_email: user.email, route: "/api/watchlist", method: "POST" });
  });

  it("a banned user's request sends auth_rejected_banned", async () => {
    const user = await createTestUser({ isBanned: true });
    signIn(user.clerkId);
    expect((await alerts.POST(req("/api/user/alerts/toggle", "POST"), routeCtx)).status).toBe(403);
    expect(named("auth_rejected_banned")[0]!.properties).toMatchObject({ user_email: user.email, route: "/api/user/alerts/toggle" });
  });
});

describe("user_logged_in (GET /api/user/me)", () => {
  it("is sent once per session, and refreshes the person profile", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    const token = tokenForSession("sess_1");
    await me.GET(req("/api/user/me", "GET", undefined, token), routeCtx);
    await me.GET(req("/api/user/me", "GET", undefined, token), routeCtx);
    await settle();
    expect(named("user_logged_in")).toHaveLength(1);
    expect(named("user_logged_in")[0]).toMatchObject({
      distinctId: user.id,
      properties: { user_email: user.email, session_id: "sess_1", user_subscription: expect.any(String) },
    });
    expect(ph.identify).toHaveBeenCalledWith(expect.objectContaining({ distinctId: user.id }));

    await me.GET(req("/api/user/me", "GET", undefined, tokenForSession("sess_2")), routeCtx);
    await settle();
    expect(named("user_logged_in")).toHaveLength(2);
  });

  it("is skipped without a session id or without Redis, and the response is still 200", async () => {
    const user = await createTestUser();
    signIn(user.clerkId);
    expect((await me.GET(req("/api/user/me", "GET", undefined, "opaque"), routeCtx)).status).toBe(200);
    redis.down = true;
    expect((await me.GET(req("/api/user/me", "GET", undefined, tokenForSession("s")), routeCtx)).status).toBe(200);
    await settle();
    expect(named("user_logged_in")).toHaveLength(0);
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
    expect(named("user_signed_up")).toEqual([
      expect.objectContaining({
        distinctId: row.id,
        properties: expect.objectContaining({
          user_email: row.email,
          user_full_name: "Ana López",
          signup_method: "google",
          created_via: "webhook",
        }),
      }),
    ]);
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
    expect(named("user_signed_up")).toEqual([
      expect.objectContaining({ distinctId: row.id, properties: expect.objectContaining({ created_via: "me_fallback" }) }),
    ]);

    ph.capture.mockClear();
    await webhook.POST(signed({ type: "user.created", data: { id: clerkId } }));
    expect(named("user_signed_up")).toHaveLength(0);
  });

  it("user.deleted sends user_deleted under the user, only when a user was deleted", async () => {
    const user = await createTestUser();
    await webhook.POST(signed({ type: "user.deleted", data: { id: user.clerkId, object: "user", deleted: true } }));
    expect(named("user_deleted")).toEqual([
      expect.objectContaining({
        distinctId: user.id,
        properties: expect.objectContaining({ user_email: user.email, deleted_by: "user" }),
      }),
    ]);

    ph.capture.mockClear();
    await webhook.POST(signed({ type: "user.deleted", data: { id: user.clerkId, object: "user", deleted: true } }));
    expect(ph.capture).not.toHaveBeenCalled();
  });
});
