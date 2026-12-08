import { ClerkAPIResponseError } from "@clerk/backend/errors";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";
import { SIGNUP_EMAIL_WAIT_MS } from "@laneta/core/email";
import { outbox, setEmailEnv } from "@/test/email";

// Real signup-email logic; the fake sender stands in for Resend.
vi.mock("@laneta/core/email", async (importOriginal) =>
  (await import("@/test/email")).withFakeSender(await importOriginal()));

const verifyToken = vi.fn();
const getUser = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
  createClerkClient: () => ({ users: { getUser: (...args: unknown[]) => getUser(...args) } }),
}));

const { GET } = await import("./route");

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
  setEmailEnv();
  outbox.reset();
});
afterEach(async () => {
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
