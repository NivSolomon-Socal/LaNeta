import { ClerkAPIResponseError } from "@clerk/backend/errors";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";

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
});
afterEach(cleanupTestUsers);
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

  it("links an existing row with the same email to the new Clerk account", async () => {
    const existing = await createTestUser();
    const newId = newClerkId();
    signInAs(newId);
    getUser.mockResolvedValue(clerkUser(newId, existing.email));

    const { user } = await (await GET(meRequest(), routeCtx)).json();
    expect(user.id).toBe(existing.id);
    expect(user.clerkId).toBe(newId);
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

  it("500 when Clerk can't be reached", async () => {
    signInAs(newClerkId());
    getUser.mockRejectedValue(new Error("network down"));

    const res = await GET(meRequest(), routeCtx);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Failed to create user" });
  });
});
