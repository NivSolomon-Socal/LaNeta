import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const segments = await import("./route");
const segment = await import("./[id]/route");

const KEY = "test-internal-key-0123456789";
type Init = { headers?: Record<string, string> };
const req = (path: string, init: Init = {}) =>
  new Request(`http://localhost/api${path}`, { headers: { authorization: "Bearer valid", ...init.headers } });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (res: Response) => res.json();

async function signIn(role: "user" | "admin" = "admin") {
  const u = await createTestUser({ role });
  verifyToken.mockResolvedValue({ sub: u.clerkId });
  return u;
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = KEY;
  verifyToken.mockReset();
});
afterEach(() => cleanupTestUsers());
afterAll(() => testDb.$disconnect());

describe("access", () => {
  it("401 without a token, 403 for a plain user", async () => {
    expect((await segments.GET(new Request("http://localhost/api/admin/segments"), routeCtx)).status).toBe(401);
    await signIn("user");
    const res = await segments.GET(req("/admin/segments"), routeCtx);
    expect(res.status).toBe(403);
    expect(await json(res)).toEqual({ success: false, error: "Forbidden - insufficient role" });
    expect((await segment.GET(req("/x"), idCtx("active"))).status).toBe(403);
  });

  it("the internal API key can read", async () => {
    const headers = { "x-api-key": KEY, authorization: "" };
    expect((await segments.GET(req("/admin/segments", { headers }), routeCtx)).status).toBe(200);
    expect((await segment.GET(req("/admin/segments/dead", { headers }), idCtx("dead"))).status).toBe(200);
  });
});

describe("GET /segments", () => {
  it("answers the engagement counts the admin app reads", async () => {
    await signIn();
    const body = await json(await segments.GET(req("/admin/segments"), routeCtx));
    expect(Object.keys(body).sort()).toEqual(["active", "cooling", "dead", "total"]);
    expect(body.total).toBe(body.active + body.cooling + body.dead);
    expect(body.active).toBeGreaterThanOrEqual(1); // the admin signed in has no emails yet
  });
});

describe("GET /segments/:segment", () => {
  it("an engagement name lists its users", async () => {
    const admin = await signIn();
    const res = await segment.GET(req(`/admin/segments/active?search=${admin.email}`), idCtx("active"));
    const body = await json(res);
    expect(body).toMatchObject({ segment: "active", total: 1, page: 1, limit: 20, totalPages: 1 });
    expect(body.users[0]).toMatchObject({ id: admin.id, email: admin.email, role: "admin" });
    expect((await json(await segment.GET(req(`/admin/segments/dead?search=${admin.email}`), idCtx("dead")))).total).toBe(0);
  });

  it("any other value is 400, as in laneta-server", async () => {
    await signIn();
    const res = await segment.GET(req("/x"), idCtx("00000000-0000-0000-0000-000000000000"));
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ success: false, error: "Invalid segment. Must be: active, cooling, dead" });
  });
});
