import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter, TOO_MANY_REQUESTS } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";

// Per-route limits counted per signed-in user (laneta-server's strictRateLimit /
// sensitiveRateLimit), on top of the general per-IP limit in proxy.ts.

const verifyToken = vi.fn();
const deleteUser = vi.fn();
const updateUser = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
  createClerkClient: () => ({
    users: {
      deleteUser: (...args: unknown[]) => deleteUser(...args),
      updateUser: (...args: unknown[]) => updateUser(...args),
    },
  }),
}));

const claim = await import("./rewards/stations/[id]/claim/route");
const me = await import("./user/me/route");
const role = await import("./admin/users/[id]/role/route");
const adminUser = await import("./admin/users/[id]/route");

const KEY = "test-internal-key-0123456789";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const MISSING_ID = "00000000-0000-0000-0000-000000000000";

function req(method: string, path: string, init: { body?: unknown; headers?: Record<string, string> } = {}) {
  return new Request(`http://localhost/api${path}`, {
    method,
    headers: { authorization: "Bearer valid", "content-type": "application/json", "x-real-ip": "203.0.113.7", ...init.headers },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });
}

type Role = "user" | "superadmin";
interface Case {
  name: string;
  limit: number;
  windowSeconds: number;
  role: Role;
  /** One cheap call (a 4xx from the route is fine: every call counts). */
  call: (headers?: Record<string, string>) => Promise<Response>;
}

const cases: Case[] = [
  {
    name: "POST /api/rewards/stations/:id/claim (strict: 2 per hour)",
    limit: 2,
    windowSeconds: 3600,
    role: "user",
    call: (headers) => claim.POST(req("POST", `/rewards/stations/${MISSING_ID}/claim`, { headers }), ctx(MISSING_ID)),
  },
  {
    name: "PATCH /api/user/me (sensitive: 10 per minute)",
    limit: 10,
    windowSeconds: 60,
    role: "user",
    call: (headers) => me.PATCH(req("PATCH", "/user/me", { body: { timeZone: "America/Mexico_City" }, headers }), ctx("")),
  },
  {
    name: "PATCH /api/admin/users/:id/role (sensitive: 10 per minute)",
    limit: 10,
    windowSeconds: 60,
    role: "superadmin",
    call: (headers) => role.PATCH(req("PATCH", `/admin/users/${MISSING_ID}/role`, { body: { role: "admin" }, headers }), ctx(MISSING_ID)),
  },
  {
    name: "DELETE /api/admin/users/:id (sensitive: 10 per minute)",
    limit: 10,
    windowSeconds: 60,
    role: "superadmin",
    call: (headers) => adminUser.DELETE(req("DELETE", `/admin/users/${MISSING_ID}`, { headers }), ctx(MISSING_ID)),
  },
];

async function signIn(who: Role) {
  const user = await createTestUser({ role: who });
  verifyToken.mockResolvedValue({ sub: user.clerkId });
  return user;
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = KEY;
  delete process.env.RATE_LIMIT_ENABLED;
  setRateLimiter(new MemoryRateLimiter());
  verifyToken.mockReset();
  deleteUser.mockReset();
  updateUser.mockReset();
});
afterEach(async () => {
  setRateLimiter(undefined);
  delete process.env.RATE_LIMIT_ENABLED;
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe.each(cases)("$name", ({ limit, windowSeconds, role: who, call }) => {
  it(`allows ${limit} calls, then answers 429 with the proxy's body and headers`, async () => {
    await signIn(who);
    for (let i = 1; i <= limit; i++) {
      const res = await call();
      expect(res.status).not.toBe(429);
      expect(res.headers.get("X-RateLimit-Limit")).toBe(String(limit));
      expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(limit - i));
    }

    const blocked = await call();
    expect(blocked.status).toBe(429);
    const body = await blocked.json();
    expect(body).toMatchObject({ success: false, error: TOO_MANY_REQUESTS });
    expect(body.retryAfter).toBeGreaterThan(0);
    expect(body.retryAfter).toBeLessThanOrEqual(windowSeconds);
    expect(blocked.headers.get("Retry-After")).toBe(String(body.retryAfter));
    expect(blocked.headers.get("X-RateLimit-Remaining")).toBe("0");
  });

  it("counts per user, not per IP", async () => {
    await signIn(who);
    for (let i = 0; i < limit; i++) await call();
    expect((await call()).status).toBe(429);

    await signIn(who); // same IP, another user
    expect((await call()).status).not.toBe(429);
  });

  it("answers 401 without a token, even when the limit is used up, and doesn't count it", async () => {
    await signIn(who);
    for (let i = 0; i < limit; i++) await call();
    expect((await call()).status).toBe(429);

    verifyToken.mockReset();
    expect((await call({ authorization: "" })).status).toBe(401);

    // A fresh user's bucket isn't touched by the 401s.
    const fresh = await signIn(who);
    verifyToken.mockReset();
    for (let i = 0; i < limit + 2; i++) expect((await call({ authorization: "" })).status).toBe(401);
    verifyToken.mockResolvedValue({ sub: fresh.clerkId });
    expect((await call()).headers.get("X-RateLimit-Remaining")).toBe(String(limit - 1));
  });

  it("does nothing when RATE_LIMIT_ENABLED=false", async () => {
    process.env.RATE_LIMIT_ENABLED = "false";
    await signIn(who);
    for (let i = 0; i < limit + 3; i++) {
      const res = await call();
      expect(res.status).not.toBe(429);
      expect(res.headers.get("X-RateLimit-Limit")).toBeNull();
    }
  });
});

describe("a rejected request does no work", () => {
  it("PATCH /api/user/me: the 11th update isn't saved", async () => {
    const user = await signIn("user");
    for (let i = 0; i < 10; i++) await me.PATCH(req("PATCH", "/user/me", { body: { timeZone: "America/Mexico_City" } }), ctx(""));

    const blocked = await me.PATCH(req("PATCH", "/user/me", { body: { timeZone: "America/Tijuana" } }), ctx(""));
    expect(blocked.status).toBe(429);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).timeZone).toBe("America/Mexico_City");
  });

  it("DELETE /api/admin/users/:id: the 11th delete doesn't reach Clerk or the database", async () => {
    await signIn("superadmin");
    for (let i = 0; i < 10; i++) await adminUser.DELETE(req("DELETE", `/admin/users/${MISSING_ID}`), ctx(MISSING_ID));

    const target = await createTestUser();
    const blocked = await adminUser.DELETE(req("DELETE", `/admin/users/${target.id}`), ctx(target.id));
    expect(blocked.status).toBe(429);
    expect(deleteUser).not.toHaveBeenCalled();
    expect((await testDb.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("ACTIVE");
  });
});

describe("internal API key requests (no user)", () => {
  it("are counted by IP", async () => {
    const internal = (ip: string) =>
      role.PATCH(req("PATCH", `/admin/users/${MISSING_ID}/role`, { body: { role: "admin" }, headers: { authorization: "", "x-api-key": KEY, "x-real-ip": ip } }), ctx(MISSING_ID));
    for (let i = 0; i < 10; i++) expect((await internal("198.51.100.1")).status).toBe(404);
    expect((await internal("198.51.100.1")).status).toBe(429);
    expect((await internal("198.51.100.2")).status).toBe(404);
  });
});
