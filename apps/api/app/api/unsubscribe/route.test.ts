import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";

const { POST } = await import("./route");

const SECRET = "test-unsubscribe-secret";
/** laneta-server's token, computed independently of @laneta/core. */
const tokenFor = (uid: string) => createHmac("sha256", SECRET).update(uid).digest("hex");

function post(body: unknown): Request {
  return new Request("http://localhost/api/unsubscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const preferencesOf = (userId: string) =>
  testDb.userPreferences.findUniqueOrThrow({
    where: { userId },
    select: { alerts: true, sportsAlerts: true, oddsAlerts: true, weeklyDigest: true, promotions: true },
  });

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", SECRET);
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("POST /api/unsubscribe", () => {
  it("200: turns off the email preferences (no sign-in needed)", async () => {
    const user = await createTestUser();

    const res = await POST(post({ uid: user.id, token: tokenFor(user.id) }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(await preferencesOf(user.id)).toEqual({
      alerts: false,
      sportsAlerts: false,
      oddsAlerts: true,
      weeklyDigest: false,
      promotions: false,
    });
  });

  it.each([
    ["no fields", {}],
    ["no token", { uid: "u" }],
    ["no uid", { token: "t" }],
    ["empty strings", { uid: "", token: "" }],
    ["non-string values", { uid: 1, token: ["t"] }],
    ["null body", null],
  ])("400 for %s", async (_name, body) => {
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Missing uid or token" });
  });

  it("400 when the body isn't JSON", async () => {
    const res = await POST(post("uid=1&token=2"));
    expect(res.status).toBe(400);
  });

  it("403 for another user's token, and nothing changes", async () => {
    const user = await createTestUser();
    const other = await createTestUser();

    const res = await POST(post({ uid: user.id, token: tokenFor(other.id) }));

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "Invalid token" });
    expect((await preferencesOf(user.id)).promotions).toBe(true);
  });

  it("404 for an unknown user", async () => {
    const uid = randomUUID();
    const res = await POST(post({ uid, token: tokenFor(uid) }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: "User not found" });
  });

  it("404 for a soft-deleted user", async () => {
    const user = await createTestUser();
    await testDb.user.update({ where: { id: user.id }, data: { status: "DELETED" } });

    const res = await POST(post({ uid: user.id, token: tokenFor(user.id) }));
    expect(res.status).toBe(404);
  });

  it("500 when UNSUBSCRIBE_SECRET is not set", async () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "");
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(post({ uid: "u", token: "t" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Internal server error" });
  });
});
