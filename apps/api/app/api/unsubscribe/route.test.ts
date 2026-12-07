import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

vi.mock("@sentry/nextjs", () => ({
  withScope: (callback: (scope: { setTag: () => void; setUser: () => void }) => void) =>
    callback({ setTag: () => {}, setUser: () => {} }),
}));

const { setErrorReporter } = await import("@laneta/core/errors");
const { POST } = await import("./route");

const SECRET = "route-test-unsubscribe-secret";
// laneta-server's token: hex HMAC-SHA256 of the user id.
const tokenFor = (uid: string, secret = SECRET) => createHmac("sha256", secret).update(uid).digest("hex");

function request(body: unknown): Request {
  return new Request("http://localhost/api/unsubscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const send = (body: unknown) => POST(request(body), routeCtx);

const reporter = vi.fn();
beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", SECRET);
  vi.spyOn(console, "info").mockImplementation(() => {});
  setErrorReporter(reporter);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setErrorReporter(null);
  reporter.mockReset();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("POST /api/unsubscribe", () => {
  it("200: turns off alerts, sportsAlerts, weeklyDigest and promotions, nothing else (no Clerk token needed)", async () => {
    const user = await createTestUser();
    await testDb.userPreferences.update({
      where: { userId: user.id },
      data: { weeklyDigest: true, oddsAlerts: true, language: "english", amountToBet: 300 },
    });

    const res = await send({ uid: user.id, token: tokenFor(user.id) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    const prefs = await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } });
    expect(prefs).toMatchObject({
      alerts: false,
      sportsAlerts: false,
      weeklyDigest: false,
      promotions: false,
      oddsAlerts: true,
      language: "english",
      amountToBet: 300,
    });
  });

  it("200: creates the missing preferences row with the four off (laneta-server answered 500)", async () => {
    const user = await createTestUser();
    await testDb.userPreferences.delete({ where: { userId: user.id } });

    const res = await send({ uid: user.id, token: tokenFor(user.id) });
    expect(res.status).toBe(200);
    expect(await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({
      alerts: false,
      sportsAlerts: false,
      weeklyDigest: false,
      promotions: false,
    });
  });

  it.each([
    [{}],
    [{ uid: "abc" }],
    [{ token: "abc" }],
    [{ uid: "", token: "abc" }],
    [{ uid: 123, token: "abc" }],
    [{ uid: "abc", token: ["abc"] }],
    [null],
  ])("400 Missing uid or token for %j", async (body) => {
    const res = await send(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Missing uid or token" });
  });

  it("400 for a body that isn't JSON", async () => {
    const res = await send("uid=abc&token=def");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Request body must be JSON" });
  });

  it("403 Invalid token for a bad token, another user's token or another secret's token", async () => {
    const user = await createTestUser();
    const other = await createTestUser();
    for (const token of ["not-a-token", tokenFor(other.id), tokenFor(user.id, "some-other-secret")]) {
      const res = await send({ uid: user.id, token });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ success: false, error: "Invalid token" });
    }
    expect(await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({ alerts: true });
  });

  it("404 User not found for an unknown user and for a deleted one", async () => {
    const missing = randomUUID();
    const deleted = await createTestUser();
    await testDb.user.update({ where: { id: deleted.id }, data: { status: "DELETED", deletedAt: new Date() } });

    for (const uid of [missing, deleted.id]) {
      const res = await send({ uid, token: tokenFor(uid) });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ success: false, error: "User not found" });
    }
  });

  it("500 and a report when UNSUBSCRIBE_SECRET is missing; no token is accepted", async () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "");
    const user = await createTestUser();
    // A token made with an empty key: must not pass just because the secret is empty too.
    const res = await send({ uid: user.id, token: tokenFor(user.id, "") });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Internal server error" });
    expect(reporter).toHaveBeenCalledOnce();
    expect(reporter).toHaveBeenCalledWith(
      expect.objectContaining({ message: "UNSUBSCRIBE_SECRET is not set" }),
      { where: "unsubscribe" },
    );
    expect(await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({ alerts: true });
  });
});
