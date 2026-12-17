import { ClerkAPIResponseError } from "@clerk/backend/errors";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";
import { SIGNUP_EMAIL_WAIT_MS } from "@laneta/core/email";
import { outbox, setEmailEnv } from "@/test/email";
import { MemoryRateLimiter } from "@laneta/redis";
import { RATE_LIMITS, setRateLimiter, TOO_MANY_REQUESTS } from "@/lib/rate-limit";

// Real signup-email logic; the fake sender stands in for Resend.
vi.mock("@laneta/core/email", async (importOriginal) =>
  (await import("@/test/email")).withFakeSender(await importOriginal()));

const verifyToken = vi.fn();
const getUser = vi.fn();
const updateUser = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
  createClerkClient: () => ({
    users: {
      getUser: (...args: unknown[]) => getUser(...args),
      updateUser: (...args: unknown[]) => updateUser(...args),
    },
  }),
}));

// PATCH /me gives Clerk up to 5s; the tests shorten that time limit (and the least
// time a retry needs), keeping everything else real.
const TEST_CLERK_DEADLINE_MS = 500;
vi.mock("@/lib/clerk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/clerk")>();
  return {
    ...actual,
    withClerkRetry: <T>(call: () => Promise<T>, options: import("@/lib/clerk").ClerkRetryOptions = {}) =>
      actual.withClerkRetry(
        call,
        options.deadlineMs === undefined ? options : { ...options, deadlineMs: TEST_CLERK_DEADLINE_MS, minTryMs: 100 },
      ),
  };
});

// Real updateProfile behind a spy, so tests can check when it runs or make it fail.
const updateProfileSpy = vi.hoisted(() => ({ fn: undefined as unknown as import("vitest").Mock }));
vi.mock("@laneta/core/profile", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@laneta/core/profile")>();
  updateProfileSpy.fn = vi.fn(actual.updateProfile);
  return { ...actual, updateProfile: (...args: Parameters<typeof actual.updateProfile>) => updateProfileSpy.fn(...args) };
});

const { GET, PATCH } = await import("./route");

function meRequest(): Request {
  return new Request("http://localhost/api/user/me", { headers: { authorization: "Bearer valid" } });
}
function signInAs(clerkId: string) {
  verifyToken.mockResolvedValue({ sub: clerkId });
}
function clerkUser(clerkId: string, email: string) {
  return {
    id: clerkId,
    firstName: "Lu",
    lastName: "Diaz",
    imageUrl: "https://img/l.png",
    primaryEmailAddressId: "e1",
    emailAddresses: [{ id: "e1", emailAddress: email, verification: { status: "verified" } }],
    externalAccounts: [{ provider: "oauth_google" }],
    unsafeMetadata: {},
  };
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
  getUser.mockReset();
  updateUser.mockReset();
  setEmailEnv();
  outbox.reset();
  delete process.env.RATE_LIMIT_ENABLED;
  updateProfileSpy.fn.mockClear();
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(async () => {
  setRateLimiter(undefined);
  vi.restoreAllMocks();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("GET /api/user/me", () => {
  it("401 without a token", async () => {
    const res = await GET(new Request("http://localhost/api/user/me"), routeCtx);
    expect(res.status).toBe(401);
  });

  it("returns the existing user in laneta-server's { success, user } shape", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.user).toMatchObject({ id: user.id, clerkId: user.clerkId, email: user.email, language: "spanish" });
    expect(body.user).not.toHaveProperty("role");
    expect(body.user).not.toHaveProperty("isBanned");
    expect(getUser).not.toHaveBeenCalled();
  });

  it("answers a user without a phone number (not blocked) and lists it in missingFields", async () => {
    const user = await createTestUser({ phoneNumber: null });
    signInAs(user.clerkId);

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user).toMatchObject({ onboardingCompleted: true, phoneNumber: null, missingFields: ["phone"] });
  });

  it("returns an empty missingFields for a user with every required field", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    expect((await (await GET(meRequest(), routeCtx)).json()).user.missingFields).toEqual([]);
  });

  it("creates the user from Clerk when the webhook hasn't arrived", async () => {
    const clerkId = newClerkId();
    signInAs(clerkId);
    getUser.mockResolvedValue(clerkUser(clerkId, `${clerkId}@Example.com`));

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(200);
    const { user } = await res.json();
    expect(user).toMatchObject({ clerkId, email: `${clerkId}@example.com`, firstName: "Lu", subscription: { type: "free" } });

    const row = await testDb.user.findUniqueOrThrow({ where: { clerkId } });
    expect(row.signupMethod).toBe("google");
  });

  it("sends the signup emails when it creates the user, and not on later calls", async () => {
    const clerkId = newClerkId();
    signInAs(clerkId);
    getUser.mockResolvedValue(clerkUser(clerkId, `${clerkId}@example.com`));

    const { user } = await (await GET(meRequest(), routeCtx)).json();
    await GET(meRequest(), routeCtx);

    expect(outbox.sent.map((e) => e.idempotencyKey).sort()).toEqual([`admin_new_user:${user.id}`, `welcome:${user.id}`]);
    expect(outbox.sent.find((e) => e.idempotencyKey === `admin_new_user:${user.id}`)!.subject).toBe(`New signup: ${clerkId}@example.com`);
  });

  it("still returns the new user when the emails fail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    outbox.failWith = "Resend is down";
    const clerkId = newClerkId();
    signInAs(clerkId);
    getUser.mockResolvedValue(clerkUser(clerkId, `${clerkId}@example.com`));

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user.clerkId).toBe(clerkId);
  });

  it("doesn't wait for a Resend that hangs: answers within the limit, the welcome retries finish in the background", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    outbox.hang = true;
    const clerkId = newClerkId();
    signInAs(clerkId);
    getUser.mockResolvedValue(clerkUser(clerkId, `${clerkId}@example.com`));

    const started = Date.now();
    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(250); // 3 attempts of 100ms would take 300ms+
    expect(outbox.waitMs).toBe(SIGNUP_EMAIL_WAIT_MS);

    const { user } = await res.json();
    await vi.waitFor(async () => {
      const log = await testDb.emailLog.findFirstOrThrow({ where: { userId: user.id } });
      expect(log).toMatchObject({ status: "failed", errorMessage: "timed out after 100ms (after 3 attempts)" });
    });
  });

  // Clerk knows only the signed-in account; any other id (the old row's account) is gone.
  function clerkKnowsOnly(clerkId: string, email: string) {
    getUser.mockImplementation(async (id: string) => {
      if (id === clerkId) return clerkUser(clerkId, email);
      throw new ClerkAPIResponseError("Not Found", { data: [], status: 404 });
    });
  }

  it("links an existing row with the same email when its old Clerk account is gone", async () => {
    const existing = await createTestUser();
    const newId = newClerkId();
    signInAs(newId);
    clerkKnowsOnly(newId, existing.email);

    const { user } = await (await GET(meRequest(), routeCtx)).json();
    expect(user.id).toBe(existing.id);
    expect(user.clerkId).toBe(newId);
    expect(getUser).toHaveBeenCalledWith(existing.clerkId);
    expect(outbox.sent).toHaveLength(0);
  });

  it("409 and no link when the row's old Clerk account still exists (our stored email is out of date)", async () => {
    const existing = await createTestUser();
    const newId = newClerkId();
    signInAs(newId);
    getUser.mockImplementation(async (id: string) => clerkUser(id, existing.email));

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: "This email is already used by another account" });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: existing.id } })).clerkId).toBe(existing.clerkId);
  });

  it("409 and no link when the row with that email is an admin, even if its Clerk account is gone", async () => {
    const admin = await createTestUser({ role: "admin" });
    const newId = newClerkId();
    signInAs(newId);
    clerkKnowsOnly(newId, admin.email);

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(409);
    expect(await testDb.user.findUniqueOrThrow({ where: { id: admin.id } })).toMatchObject({
      clerkId: admin.clerkId,
      role: "admin",
    });
  });

  it("403 when the linked row is banned", async () => {
    const banned = await createTestUser({ isBanned: true });
    const newId = newClerkId();
    signInAs(newId);
    clerkKnowsOnly(newId, banned.email);

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "Your account has been suspended" });
  });

  it("400 when the Clerk user has no email", async () => {
    const clerkId = newClerkId();
    signInAs(clerkId);
    getUser.mockResolvedValue({ ...clerkUser(clerkId, "x"), emailAddresses: [] });

    expect((await GET(meRequest(), routeCtx)).status).toBe(400);
  });

  it("400 and no link when the primary email is not verified", async () => {
    const existing = await createTestUser();
    const clerkId = newClerkId();
    signInAs(clerkId);
    getUser.mockResolvedValue({
      ...clerkUser(clerkId, existing.email),
      emailAddresses: [{ id: "e1", emailAddress: existing.email, verification: { status: "unverified" } }],
    });

    expect((await GET(meRequest(), routeCtx)).status).toBe(400);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: existing.id } })).clerkId).toBe(existing.clerkId);
  });

  it("401 (not 500) when the Clerk user was deleted but the token is still valid", async () => {
    const clerkId = newClerkId();
    signInAs(clerkId);
    getUser.mockRejectedValue(new ClerkAPIResponseError("Not Found", { data: [], status: 404 }));

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: "Unauthorized - user not found" });
    expect(await testDb.user.findUnique({ where: { clerkId } })).toBeNull();
  });

  it("retries a brief Clerk error (rate limited) and creates the user", async () => {
    const clerkId = newClerkId();
    signInAs(clerkId);
    getUser
      .mockRejectedValueOnce(new ClerkAPIResponseError("Too Many Requests", { data: [], status: 429 }))
      .mockResolvedValue(clerkUser(clerkId, `${clerkId}@example.com`));

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(200);
    expect(getUser).toHaveBeenCalledTimes(2);
    expect(await testDb.user.findUnique({ where: { clerkId } })).not.toBeNull();
  });

  it("500 when Clerk can't be reached after 3 tries", async () => {
    signInAs(newClerkId());
    getUser.mockRejectedValue(new ClerkAPIResponseError("Service Unavailable", { data: [], status: 503 }));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(500);
    expect(getUser).toHaveBeenCalledTimes(3);
    expect(await res.json()).toEqual({ success: false, error: "Failed to create user" });
    logged.mockRestore();
  });
});

function patchRequest(body: unknown, raw = false): Request {
  return new Request("http://localhost/api/user/me", {
    method: "PATCH",
    headers: { authorization: "Bearer valid", "content-type": "application/json" },
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

describe("PATCH /api/user/me", () => {
  it("401 without a token", async () => {
    const res = await PATCH(new Request("http://localhost/api/user/me", { method: "PATCH", body: "{}" }), routeCtx);
    expect(res.status).toBe(401);
  });

  it("404 when the signed-in user has no row yet", async () => {
    signInAs(newClerkId());
    const res = await PATCH(patchRequest({ alerts: false }), routeCtx);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: "User not found" });
  });

  it("lets an onboarded user without a phone number add one, which clears missingFields", async () => {
    const user = await createTestUser({ phoneNumber: null });
    signInAs(user.clerkId);

    const res = await PATCH(patchRequest({ phoneNumber: "55 1234 5678", phoneCountry: "MX" }), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user).toMatchObject({ phoneNumber: "+525512345678", missingFields: [] });
  });

  it("updates preferences without calling Clerk", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await PATCH(
      patchRequest({ amountToBet: 250, timeZone: "america/cancun", phoneNumber: "55 1234 5678", emailPreferences: { promotions: false } }),
      routeCtx,
    );
    expect(res.status).toBe(200);
    const { success, user: body } = await res.json();
    expect(success).toBe(true);
    expect(body).toMatchObject({
      id: user.id,
      amountToBet: 250,
      timeZone: "America/Cancun",
      phoneNumber: "+525512345678",
      emailPreferences: { promotions: false },
    });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("pushes name changes to Clerk, then saves them", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    updateUser.mockResolvedValue({});

    const res = await PATCH(patchRequest({ firstName: " Lu ", lastName: "Diaz", alerts: false }), routeCtx);
    expect(res.status).toBe(200);
    expect(updateUser).toHaveBeenCalledWith(user.clerkId, { firstName: "Lu", lastName: "Diaz" });
    expect((await res.json()).user).toMatchObject({ firstName: "Lu", lastName: "Diaz", alerts: false });
  });

  it("saves oddsAlerts and returns it", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await PATCH(patchRequest({ oddsAlerts: false }), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user).toMatchObject({ oddsAlerts: false, alerts: true });
  });

  it("calls Clerk before opening the transaction, so no row lock is held during the call", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const order: string[] = [];
    updateUser.mockImplementation(async () => {
      order.push("clerk");
      return {};
    });
    const real = updateProfileSpy.fn.getMockImplementation()!;
    updateProfileSpy.fn.mockImplementationOnce((...args: unknown[]) => {
      order.push("db");
      return real(...args);
    });

    const res = await PATCH(patchRequest({ firstName: "Lu", amountToBet: 77 }), routeCtx);
    expect(res.status).toBe(200);
    expect(order).toEqual(["clerk", "db"]);
  });

  it("doesn't touch the database when Clerk fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await createTestUser();
    signInAs(user.clerkId);
    updateUser.mockRejectedValue(new ClerkAPIResponseError("Not Found", { data: [], status: 404 }));

    const res = await PATCH(patchRequest({ firstName: "Lu", amountToBet: 999 }), routeCtx);
    expect(res.status).toBe(502);
    expect(updateProfileSpy.fn).not.toHaveBeenCalled();
  });

  it("500 when Clerk accepts the name but the database write fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await createTestUser();
    signInAs(user.clerkId);
    updateUser.mockResolvedValue({});
    updateProfileSpy.fn.mockRejectedValueOnce(new Error("db down"));

    const res = await PATCH(patchRequest({ firstName: "Lu", amountToBet: 999 }), routeCtx);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Failed to update user" });
    expect(updateUser).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain("after Clerk accepted the name");
  });

  it("retries a brief Clerk error on the name change, then saves", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    updateUser
      .mockRejectedValueOnce(new ClerkAPIResponseError("Service Unavailable", { data: [], status: 503 }))
      .mockResolvedValue({});

    const res = await PATCH(patchRequest({ firstName: "Lu", amountToBet: 77 }), routeCtx);
    expect(res.status).toBe(200);
    expect(updateUser).toHaveBeenCalledTimes(2);
    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id }, include: { preferences: true } });
    expect(row.firstName).toBe("Lu");
    expect(row.preferences?.amountToBet).toBe(77);
  });

  it.each([400, 422])("400 with Clerk's message when Clerk refuses the name (%i), after one try, nothing saved", async (status) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const user = await createTestUser();
    signInAs(user.clerkId);
    updateUser.mockRejectedValue(
      new ClerkAPIResponseError("Unprocessable", {
        data: [{ code: "form_param_format_invalid", message: "is invalid", long_message: "first_name is invalid" }],
        status,
      }),
    );

    const res = await PATCH(patchRequest({ firstName: "Lu", amountToBet: 999 }), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "first_name is invalid" });
    expect(updateUser).toHaveBeenCalledTimes(1);
    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id }, include: { preferences: true } });
    expect(row.firstName).not.toBe("Lu");
    expect(row.preferences?.amountToBet).not.toBe(999);
  });

  it("502 for other Clerk errors that won't pass (e.g. 404), after one try", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await createTestUser();
    signInAs(user.clerkId);
    updateUser.mockRejectedValue(new ClerkAPIResponseError("Not Found", { data: [], status: 404 }));

    const res = await PATCH(patchRequest({ firstName: "Lu" }), routeCtx);
    expect(res.status).toBe(502);
    expect(updateUser).toHaveBeenCalledTimes(1);
  });

  it("502 and nothing saved when Clerk doesn't answer in time; no other try is sent", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await createTestUser();
    signInAs(user.clerkId);
    updateUser.mockReturnValue(new Promise(() => {}));

    const started = Date.now();
    const res = await PATCH(patchRequest({ firstName: "Lu", amountToBet: 999 }), routeCtx);
    expect(res.status).toBe(502);
    expect(Date.now() - started).toBeLessThan(TEST_CLERK_DEADLINE_MS + 1000);
    expect(await res.json()).toEqual({ success: false, error: "Failed to update profile with auth provider" });

    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id }, include: { preferences: true } });
    expect(row.firstName).not.toBe("Lu");
    expect(row.preferences?.amountToBet).not.toBe(999);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(updateUser).toHaveBeenCalledTimes(1);
    // Logged as an unknown outcome, not as "nothing saved".
    expect(error.mock.calls[0]?.[0]).toContain("may still change in Clerk");
  });

  it("200 for a lone time zone it doesn't know, with nothing changed", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await PATCH(patchRequest({ timeZone: "Etc/Unknown" }), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user.id).toBe(user.id);
  });

  it("ignores an unknown phoneCountry sent without a phoneNumber", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await PATCH(patchRequest({ alerts: false, phoneCountry: "XX" }), routeCtx);
    expect(res.status).toBe(200);
    expect((await res.json()).user.alerts).toBe(false);
  });

  it("502 and nothing saved when Clerk rejects the name change", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    updateUser.mockRejectedValue(new Error("clerk down"));

    const res = await PATCH(patchRequest({ firstName: "Lu", amountToBet: 999 }), routeCtx);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ success: false, error: "Failed to update profile with auth provider" });

    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id }, include: { preferences: true } });
    expect(row.firstName).not.toBe("Lu");
    expect(row.preferences?.amountToBet).not.toBe(999);
  });

  it("400 with the first problem as error and all of them in details", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await PATCH(patchRequest({ timeToSpendMinutes: 90.5, language: "french" }), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      error: "language must be spanish or english",
      details: ["language must be spanish or english", "timeToSpendMinutes must be a whole number of minutes"],
    });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("400 when there's nothing to update", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await PATCH(patchRequest({ role: "admin" }), routeCtx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("No valid fields to update");
  });

  it("400 when the body isn't JSON", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await PATCH(patchRequest("{not json", true), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Request body must be JSON" });
  });

  describe("rate limit (10 a minute per user)", () => {
    it("answers 429 with Retry-After on the 11th request and saves nothing", async () => {
      const user = await createTestUser();
      signInAs(user.clerkId);
      const { limit } = RATE_LIMITS.sensitive;

      for (let i = 1; i <= limit; i++) {
        const res = await PATCH(patchRequest({ amountToBet: i }), routeCtx);
        expect(res.status).toBe(200);
        expect(res.headers.get("X-RateLimit-Limit")).toBe(String(limit));
        expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(limit - i));
      }

      const res = await PATCH(patchRequest({ amountToBet: 999 }), routeCtx);
      expect(res.status).toBe(429);
      expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect(await res.json()).toMatchObject({ success: false, error: TOO_MANY_REQUESTS });
      const prefs = await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } });
      expect(prefs.amountToBet).toBe(limit);
    });

    it("counts per user: another user from the same IP isn't blocked", async () => {
      const [first, second] = [await createTestUser(), await createTestUser()];
      const fromSameIp = (body: unknown) => {
        const req = patchRequest(body);
        req.headers.set("x-forwarded-for", "203.0.113.7");
        return req;
      };

      signInAs(first.clerkId);
      for (let i = 0; i <= RATE_LIMITS.sensitive.limit; i++) await PATCH(fromSameIp({ alerts: false }), routeCtx);
      expect((await PATCH(fromSameIp({ alerts: false }), routeCtx)).status).toBe(429);

      signInAs(second.clerkId);
      expect((await PATCH(fromSameIp({ alerts: false }), routeCtx)).status).toBe(200);
    });

    it("doesn't count requests that fail auth", async () => {
      const user = await createTestUser();
      verifyToken.mockRejectedValue(new Error("bad token"));
      vi.spyOn(console, "warn").mockImplementation(() => {});
      for (let i = 0; i <= RATE_LIMITS.sensitive.limit; i++) {
        expect((await PATCH(patchRequest({ alerts: false }), routeCtx)).status).toBe(401);
      }

      signInAs(user.clerkId);
      const res = await PATCH(patchRequest({ alerts: false }), routeCtx);
      expect(res.status).toBe(200);
      expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(RATE_LIMITS.sensitive.limit - 1));
    });

    it("is off with RATE_LIMIT_ENABLED=false", async () => {
      process.env.RATE_LIMIT_ENABLED = "false";
      const user = await createTestUser();
      signInAs(user.clerkId);
      for (let i = 0; i <= RATE_LIMITS.sensitive.limit; i++) {
        expect((await PATCH(patchRequest({ alerts: false }), routeCtx)).status).toBe(200);
      }
    });
  });
});
