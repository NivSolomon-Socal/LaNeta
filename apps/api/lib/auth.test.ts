import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

// The real lookup unless a test makes it fail (e.g. the database is down).
const findAuthUser = vi.fn();
vi.mock("@laneta/core/users", async (importOriginal) => {
  const real = await importOriginal<typeof import("@laneta/core/users")>();
  findAuthUser.mockImplementation(real.findAuthUserByClerkId);
  return { ...real, findAuthUserByClerkId: (...args: Parameters<typeof real.findAuthUserByClerkId>) => findAuthUser(...args) };
});

// Sentry scope spy: the user id reaches Sentry through scope.setUser.
const scope = { setTag: vi.fn(), setUser: vi.fn() };
vi.mock("@sentry/nextjs", () => ({
  withScope: (callback: (s: typeof scope) => void) => callback(scope),
}));

const { setErrorReporter } = await import("@laneta/core/errors");
const { withApiKey, withAuth, withRole } = await import("./auth");

const API_KEY = "test-internal-key-0123456789";
const ok = vi.fn(async (_req: Request, auth: unknown) => Response.json({ auth }));

function req(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/x", { headers });
}
function bearer(token = "valid") {
  return { authorization: `Bearer ${token}` };
}
// Token "valid" resolves to whatever clerkId the test signs in as.
function signInAs(clerkId: string) {
  verifyToken.mockImplementation(async (token: string) => {
    if (token !== "valid") throw new Error("bad token");
    return { sub: clerkId };
  });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  delete process.env.CLERK_JWT_KEY;
  process.env.INTERNAL_API_KEY = API_KEY;
  verifyToken.mockReset();
  ok.mockClear();
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("withAuth", () => {
  it("401 without an Authorization header", async () => {
    const res = await withAuth(ok)(req(), routeCtx);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: "Unauthorized - authentication required" });
    expect(ok).not.toHaveBeenCalled();
  });

  it("checks the token's origin against CLERK_AUTHORIZED_PARTIES when it is set", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    process.env.CLERK_AUTHORIZED_PARTIES = "https://app.example.com, https://admin.example.com";
    try {
      await withAuth(ok)(req(bearer()), routeCtx);
      expect(verifyToken).toHaveBeenCalledWith("valid", {
        secretKey: "sk_test_dummy",
        authorizedParties: ["https://app.example.com", "https://admin.example.com"],
      });
    } finally {
      delete process.env.CLERK_AUTHORIZED_PARTIES;
    }
  });

  it("answers a JSON 500, not a 401, when neither CLERK_JWT_KEY nor CLERK_SECRET_KEY is set", async () => {
    delete process.env.CLERK_SECRET_KEY;
    signInAs("user_x");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await withAuth(ok)(req(bearer()), routeCtx);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Authentication is not configured" });
    expect(logged).toHaveBeenCalledWith("[auth] neither CLERK_JWT_KEY nor CLERK_SECRET_KEY is set");
    expect(verifyToken).not.toHaveBeenCalled();
    expect(ok).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  describe("CLERK_JWT_KEY", () => {
    const PEM = "-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkq\n-----END PUBLIC KEY-----";

    it("verifies locally with the JWT key instead of the secret key", async () => {
      const user = await createTestUser();
      signInAs(user.clerkId);
      process.env.CLERK_JWT_KEY = PEM;

      const res = await withAuth(ok)(req(bearer()), routeCtx);
      expect(res.status).toBe(200);
      expect(verifyToken).toHaveBeenCalledWith("valid", { jwtKey: PEM, authorizedParties: undefined });
    });

    it("passes CLERK_AUTHORIZED_PARTIES along with the JWT key", async () => {
      signInAs("user_x");
      process.env.CLERK_JWT_KEY = PEM;
      process.env.CLERK_AUTHORIZED_PARTIES = "https://app.example.com";
      try {
        await withAuth(ok)(req(bearer()), routeCtx);
        expect(verifyToken).toHaveBeenCalledWith("valid", {
          jwtKey: PEM,
          authorizedParties: ["https://app.example.com"],
        });
      } finally {
        delete process.env.CLERK_AUTHORIZED_PARTIES;
      }
    });

    it("works without CLERK_SECRET_KEY", async () => {
      const user = await createTestUser();
      signInAs(user.clerkId);
      delete process.env.CLERK_SECRET_KEY;
      process.env.CLERK_JWT_KEY = PEM;

      const res = await withAuth(ok)(req(bearer()), routeCtx);
      expect(res.status).toBe(200);
    });

    it("an empty or blank CLERK_JWT_KEY falls back to the secret key", async () => {
      signInAs("user_x");
      process.env.CLERK_JWT_KEY = "   ";
      await withAuth(ok)(req(bearer()), routeCtx);
      expect(verifyToken).toHaveBeenCalledWith("valid", { secretKey: "sk_test_dummy", authorizedParties: undefined });
    });

    it("401 when the token doesn't verify against the JWT key", async () => {
      signInAs("user_x");
      process.env.CLERK_JWT_KEY = PEM;
      const res = await withAuth(ok)(req(bearer("signed-by-another-key")), routeCtx);
      expect(res.status).toBe(401);
      expect(ok).not.toHaveBeenCalled();
    });
  });

  it("401 with an invalid token", async () => {
    signInAs("user_x");
    const res = await withAuth(ok)(req(bearer("forged")), routeCtx);
    expect(res.status).toBe(401);
  });

  it("passes the database user to the handler", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await withAuth(ok)(req(bearer()), routeCtx);
    expect(res.status).toBe(200);
    const { auth } = await res.json();
    expect(auth).toMatchObject({ kind: "user", clerkId: user.clerkId, user: { id: user.id, role: "user" } });
    expect(verifyToken).toHaveBeenCalledWith("valid", { secretKey: "sk_test_dummy" });
  });

  it("accepts the scheme in any case ('bearer', 'BEARER')", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    for (const scheme of ["bearer", "BEARER"]) {
      const res = await withAuth(ok)(req({ authorization: `${scheme} valid` }), routeCtx);
      expect(res.status).toBe(200);
    }
  });

  it("401 for an empty Bearer or a non-Bearer scheme, without calling Clerk", async () => {
    signInAs("user_x");
    for (const authorization of ["Bearer ", "Bearer    ", "Basic dXNlcjpwYXNz", "Bearervalid"]) {
      expect((await withAuth(ok)(req({ authorization }), routeCtx)).status).toBe(401);
    }
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it("403 for a banned user", async () => {
    const user = await createTestUser({ isBanned: true });
    signInAs(user.clerkId);

    const res = await withAuth(ok)(req(bearer()), routeCtx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "Your account has been suspended" });
  });

  it("401 for a soft-deleted user, even with a valid token", async () => {
    const user = await createTestUser();
    await testDb.user.update({ where: { id: user.id }, data: { status: "DELETED", deletedAt: new Date() } });
    signInAs(user.clerkId);

    const res = await withAuth(ok)(req(bearer()), routeCtx);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: "Unauthorized - account deleted" });
    expect(ok).not.toHaveBeenCalled();
  });

  it("401 for a valid token with no database user", async () => {
    signInAs(newClerkId());
    expect((await withAuth(ok)(req(bearer()), routeCtx)).status).toBe(401);
  });

  it("passes kind 'pending' with allowMissingUser", async () => {
    const clerkId = newClerkId();
    signInAs(clerkId);

    const res = await withAuth(ok, { allowMissingUser: true })(req(bearer()), routeCtx);
    expect((await res.json()).auth).toEqual({ kind: "pending", clerkId, user: null });
  });

  it("ignores X-API-Key unless allowApiKey is set", async () => {
    expect((await withAuth(ok)(req({ "x-api-key": API_KEY }), routeCtx)).status).toBe(401);

    const res = await withAuth(ok, { allowApiKey: true })(req({ "x-api-key": API_KEY }), routeCtx);
    expect((await res.json()).auth).toEqual({ kind: "internal" });
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it("rejects a wrong API key (falls through to Clerk auth)", async () => {
    const res = await withAuth(ok, { allowApiKey: true })(req({ "x-api-key": "wrong" }), routeCtx);
    expect(res.status).toBe(401);
  });
});

describe("withRole", () => {
  it("403 when the role is not allowed", async () => {
    const user = await createTestUser({ role: "user" });
    signInAs(user.clerkId);

    const res = await withRole(["admin", "superadmin"], ok)(req(bearer()), routeCtx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "Forbidden - insufficient role" });
  });

  it("passes an allowed role", async () => {
    const user = await createTestUser({ role: "admin" });
    signInAs(user.clerkId);

    expect((await withRole(["admin", "superadmin"], ok)(req(bearer()), routeCtx)).status).toBe(200);
  });

  it("passes internal API key requests when allowed", async () => {
    const res = await withRole(["superadmin"], ok, { allowApiKey: true })(req({ "x-api-key": API_KEY }), routeCtx);
    expect(res.status).toBe(200);
  });
});

describe("withApiKey", () => {
  const handler = vi.fn(async () => Response.json({ ok: true }));

  it("200 with the right key, 401 otherwise", async () => {
    expect((await withApiKey(handler)(req({ "x-api-key": API_KEY }), routeCtx)).status).toBe(200);
    expect((await withApiKey(handler)(req({ "x-api-key": "nope" }), routeCtx)).status).toBe(401);
    expect((await withApiKey(handler)(req(), routeCtx)).status).toBe(401);
  });

  it("401 when INTERNAL_API_KEY is not configured", async () => {
    delete process.env.INTERNAL_API_KEY;
    expect((await withApiKey(handler)(req({ "x-api-key": "" }), routeCtx)).status).toBe(401);
  });
});

describe("errors inside the wrappers", () => {
  const reporter = vi.fn();
  const GENERIC = { success: false, error: "Internal server error" };
  const boom = vi.fn(async (): Promise<Response> => {
    throw new Error("secret database detail");
  });

  beforeEach(() => setErrorReporter(reporter));
  afterEach(() => {
    setErrorReporter(null);
    reporter.mockReset();
    boom.mockClear();
    scope.setTag.mockClear();
    scope.setUser.mockClear();
  });

  async function expectGeneric500(res: Response) {
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual(GENERIC);
    expect(JSON.stringify(body)).not.toContain("secret");
  }

  it("withAuth: a throwing handler gives the generic 500, reported once with the user id", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    await expectGeneric500(await withAuth(boom)(req(bearer()), routeCtx));
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(expect.objectContaining({ message: "secret database detail" }), {
      where: "/api/x",
    });
    expect(scope.setUser).toHaveBeenCalledWith({ id: user.id });
    expect(scope.setTag).toHaveBeenCalledWith("method", "GET");
  });

  it("withAuth: uses the given `where`, and the Clerk id for a pending user", async () => {
    const clerkId = newClerkId();
    signInAs(clerkId);

    const res = await withAuth(boom, { allowMissingUser: true, where: "user/me" })(req(bearer()), routeCtx);
    await expectGeneric500(res);
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(expect.any(Error), { where: "user/me", clerkId });
    expect(scope.setUser).not.toHaveBeenCalled();
  });

  it("withAuth: a failure while loading the user (database down) gives the generic 500", async () => {
    signInAs("user_x");
    findAuthUser.mockRejectedValueOnce(new Error("connection refused"));

    await expectGeneric500(await withAuth(ok)(req(bearer()), routeCtx));
    expect(ok).not.toHaveBeenCalled();
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(scope.setUser).not.toHaveBeenCalled();
  });

  it("withRole: a throwing handler gives the generic 500, reported once (not twice) with the user id", async () => {
    const user = await createTestUser({ role: "admin" });
    signInAs(user.clerkId);

    await expectGeneric500(await withRole(["admin"], boom, { where: "admin/stats" })(req(bearer()), routeCtx));
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(expect.any(Error), { where: "admin/stats" });
    expect(scope.setUser).toHaveBeenCalledTimes(1);
    expect(scope.setUser).toHaveBeenCalledWith({ id: user.id });
  });

  it("withApiKey: a throwing handler gives the generic 500, reported once without a user", async () => {
    await expectGeneric500(await withApiKey(boom)(req({ "x-api-key": API_KEY }), routeCtx));
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(expect.any(Error), { where: "/api/x" });
    expect(scope.setUser).not.toHaveBeenCalled();
  });

  it("auth failures keep their 401 and 403 and report nothing", async () => {
    expect((await withAuth(boom)(req(), routeCtx)).status).toBe(401);
    expect((await withApiKey(boom)(req({ "x-api-key": "nope" }), routeCtx)).status).toBe(401);

    const user = await createTestUser({ role: "user" });
    signInAs(user.clerkId);
    expect((await withRole(["admin"], boom)(req(bearer()), routeCtx)).status).toBe(403);

    const banned = await createTestUser({ isBanned: true });
    signInAs(banned.clerkId);
    expect((await withAuth(boom)(req(bearer()), routeCtx)).status).toBe(403);

    expect(boom).not.toHaveBeenCalled();
    expect(reporter).not.toHaveBeenCalled();
  });
});
