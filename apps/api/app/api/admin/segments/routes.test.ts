import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const segments = await import("./route");
const fromConfig = await import("./from-config/route");
const segment = await import("./[id]/route");
const preview = await import("./[id]/preview/route");
const refresh = await import("./[id]/refresh-count/route");

const KEY = "test-internal-key-0123456789";
type Init = { method?: string; body?: unknown; headers?: Record<string, string> };
const req = (path: string, init: Init = {}) =>
  new Request(`http://localhost/api${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: "Bearer valid", "content-type": "application/json", ...init.headers },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });
const post = (path: string, body?: unknown) => req(path, { method: "POST", body: body ?? {} });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (res: Response) => res.json();
const NOBODY = "00000000-0000-0000-0000-000000000000";

const adminIds: string[] = [];
async function signIn(role: "user" | "admin" = "admin") {
  const u = await createTestUser({ role });
  adminIds.push(u.id);
  verifyToken.mockResolvedValue({ sub: u.clerkId });
  return u;
}
const named = (name: string, extra: object = {}) => ({ name, audienceType: "email_list", audienceConfig: { emails: ["someone@example.com"] }, ...extra });

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = KEY;
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  verifyToken.mockReset();
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(async () => {
  setRateLimiter(undefined);
  const ids = adminIds.splice(0);
  await testDb.auditLog.deleteMany({ where: { adminId: { in: ids } } });
  await testDb.segment.deleteMany({ where: { createdById: { in: ids } } });
  await cleanupTestUsers();
});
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

  it("the internal API key can read, but can't own a new segment", async () => {
    const headers = { "x-api-key": KEY, authorization: "" };
    expect((await segments.GET(req("/admin/segments", { headers }), routeCtx)).status).toBe(200);
    const res = await segments.POST(req("/admin/segments", { method: "POST", headers, body: named("n") }), routeCtx);
    expect(res.status).toBe(400);
  });

  it("changes are rate limited (10 a minute per admin)", async () => {
    await signIn();
    for (let i = 0; i < 10; i++) expect((await fromConfig.POST(post("/x"), routeCtx)).status).toBe(400);
    expect((await fromConfig.POST(post("/x"), routeCtx)).status).toBe(429);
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

  it("?type=custom lists the saved segments (archived hidden), with CSV", async () => {
    const admin = await signIn();
    const name = `Custom ${admin.id}`;
    expect((await segments.POST(post("/admin/segments", named(name)), routeCtx)).status).toBe(201);
    const list = await json(await segments.GET(req(`/admin/segments?type=custom&search=${admin.id}`), routeCtx));
    expect(list).toMatchObject({ page: 1, limit: 50, total: 1, totalPages: 1 });
    expect(list.items[0]).toMatchObject({ name, createdBy: { id: admin.id } });

    const csv = await segments.GET(req(`/admin/segments?type=custom&search=${admin.id}&format=csv`), routeCtx);
    expect(csv.headers.get("content-disposition")).toMatch(/segments-\d{4}-\d{2}-\d{2}\.csv/);
    expect(await csv.text()).toContain(name);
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

  it("any other value is a saved segment id", async () => {
    await signIn();
    const created = await json(await segments.POST(post("/admin/segments", named("By id")), routeCtx));
    const got = await json(await segment.GET(req("/x"), idCtx(created.id)));
    expect(got).toMatchObject({ id: created.id, name: "By id" });
    expect(got.createdBy).toHaveProperty("email");
    const missing = await segment.GET(req("/x"), idCtx(NOBODY));
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ success: false, error: "Segment not found" });
  });
});

describe("saved segments", () => {
  it("create (+previewCount), duplicate 409, validation 400, audit", async () => {
    const admin = await signIn();
    const target = await createTestUser();
    const res = await segments.POST(post("/admin/segments?previewCount=true", named("Counted", { audienceConfig: { emails: [target.email] } })), routeCtx);
    expect(res.status).toBe(201);
    const created = await json(res);
    expect(created).toMatchObject({ name: "Counted", cachedCount: 1, createdById: admin.id });

    const dup = await segments.POST(post("/admin/segments", named("Counted")), routeCtx);
    expect(dup.status).toBe(409);
    expect(await json(dup)).toEqual({ success: false, error: "A segment with that name already exists" });
    expect(await json(await segments.POST(post("/admin/segments", { name: "x" }), routeCtx))).toEqual({ success: false, error: "audienceType is required" });

    const audit = await testDb.auditLog.findMany({ where: { targetId: created.id } });
    expect(audit.map((a) => a.action)).toEqual(["segment.create"]);
  });

  it("from-config always counts", async () => {
    await signIn();
    const res = await fromConfig.POST(post("/admin/segments/from-config", named("FC", { audienceConfig: { emails: ["nobody-at-all@example.com"] } })), routeCtx);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ name: "FC", cachedCount: 0 });
  });

  it("patch, preview, refresh-count, archive", async () => {
    await signIn();
    const target = await createTestUser();
    const created = await json(await segments.POST(post("/admin/segments", named("Life", { audienceConfig: { emails: [target.email] } })), routeCtx));

    const patched = await segment.PATCH(req("/x", { method: "PATCH", body: { description: "new" } }), idCtx(created.id));
    expect(await json(patched)).toMatchObject({ description: "new" });
    const bad = await segment.PATCH(req("/x", { method: "PATCH", body: { audienceType: "segment", audienceConfig: { segment: "z" } } }), idCtx(created.id));
    expect(await json(bad)).toEqual({ success: false, error: "Invalid segment: z" });
    expect((await segment.PATCH(req("/x", { method: "PATCH", body: {} }), idCtx(NOBODY))).status).toBe(404);

    expect(await json(await preview.POST(post("/x"), idCtx(created.id)))).toMatchObject({ count: 1, sample: [{ email: target.email }] });
    expect((await preview.POST(post("/x"), idCtx(NOBODY))).status).toBe(404);
    expect(await json(await refresh.POST(post("/x"), idCtx(created.id)))).toMatchObject({ id: created.id, cachedCount: 1 });
    expect((await refresh.POST(post("/x"), idCtx(NOBODY))).status).toBe(404);

    const del = await segment.DELETE(req("/x", { method: "DELETE" }), idCtx(created.id));
    expect(await json(del)).toEqual({ success: true });
    expect(await json(await segment.GET(req("/x"), idCtx(created.id)))).toMatchObject({ isArchived: true });
    expect((await segment.DELETE(req("/x", { method: "DELETE" }), idCtx(NOBODY))).status).toBe(404);
    const actions = (await testDb.auditLog.findMany({ where: { targetId: created.id }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
    expect(actions).toEqual(["segment.create", "segment.update", "segment.archive"]);
  });
});
