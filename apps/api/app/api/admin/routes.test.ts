import { ClerkAPIResponseError } from "@clerk/backend/errors";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser as createUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
const deleteUser = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
  createClerkClient: () => ({ users: { deleteUser: (...args: unknown[]) => deleteUser(...args) } }),
}));

const users = await import("./users/route");
const user = await import("./users/[id]/route");
const role = await import("./users/[id]/role/route");
const ban = await import("./users/[id]/ban/route");
const preferences = await import("./users/[id]/preferences/route");
const stats = await import("./stats/route");
const trends = await import("./stats/trends/route");
const auditLog = await import("./audit-log/route");
const search = await import("./search/route");
const me = await import("../user/me/route");

const KEY = "test-internal-key-0123456789";
type Who = "user" | "admin" | "superadmin";

function req(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  return new Request(`http://localhost/api${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: "Bearer valid", "content-type": "application/json", ...init.headers },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

// Audit rows are cleaned up only for users this file created: other test files share the database.
const createdIds: string[] = [];
async function createTestUser(overrides: Parameters<typeof createUser>[0] = {}) {
  const u = await createUser(overrides);
  createdIds.push(u.id);
  return u;
}

async function signIn(who: Who) {
  const u = await createTestUser({ role: who });
  verifyToken.mockResolvedValue({ sub: u.clerkId });
  return u;
}
async function auditFor(targetId: string) {
  return testDb.auditLog.findMany({ where: { targetId } });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = KEY;
  verifyToken.mockReset();
  deleteUser.mockReset();
});
afterEach(async () => {
  await testDb.auditLog.deleteMany({ where: { targetId: { in: createdIds.splice(0) } } });
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("access", () => {
  it("401 without a token, 403 for a plain user", async () => {
    const noToken = await stats.GET(new Request("http://localhost/api/admin/stats"), routeCtx);
    expect(noToken.status).toBe(401);

    await signIn("user");
    const res = await stats.GET(req("/admin/stats"), routeCtx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "Forbidden - insufficient role" });
  });

  it("role changes and deletes are superadmin only", async () => {
    const admin = await signIn("admin");
    const target = await createTestUser();
    expect((await role.PATCH(req(`/admin/users/${target.id}/role`, { method: "PATCH", body: { role: "admin" } }), ctx(target.id))).status).toBe(403);
    expect((await user.DELETE(req(`/admin/users/${target.id}`, { method: "DELETE" }), ctx(target.id))).status).toBe(403);
    expect(admin.role).toBe("admin");
  });

  it("the internal API key works, and its audit rows have no admin", async () => {
    const target = await createTestUser();
    const res = await ban.PATCH(
      new Request(`http://localhost/api/admin/users/${target.id}/ban`, {
        method: "PATCH",
        headers: { "x-api-key": KEY, "content-type": "application/json", "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
        body: JSON.stringify({ isBanned: true }),
      }),
      ctx(target.id),
    );
    expect(await res.json()).toEqual({ success: true });
    expect(await auditFor(target.id)).toMatchObject([{ action: "user.ban", adminId: null, ipAddress: "203.0.113.9" }]);
  });
});

describe("users", () => {
  it("lists with filters, as JSON and as CSV", async () => {
    await signIn("admin");
    const target = await createTestUser();

    const json = await (await users.GET(req(`/admin/users?search=${target.clerkId}`), routeCtx)).json();
    expect(json).toMatchObject({ total: 1, page: 1, limit: 20, totalPages: 1, users: [{ id: target.id, subscription: null }] });

    const csv = await users.GET(req(`/admin/users?search=${target.clerkId}&format=csv`), routeCtx);
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="users-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect((await csv.text()).split("\n")).toHaveLength(2);
  });

  it("detail: 200 for an active user, 404 for a deleted one", async () => {
    await signIn("admin");
    const target = await createTestUser();
    const res = await user.GET(req(`/admin/users/${target.id}`), ctx(target.id));
    expect(await res.json()).toMatchObject({ id: target.id, segment: null, referredByUser: null, referredUsers: [] });

    await testDb.user.update({ where: { id: target.id }, data: { status: "DELETED" } });
    const gone = await user.GET(req(`/admin/users/${target.id}`), ctx(target.id));
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ success: false, error: "User not found" });
  });

  it("role: changes it, with the old error strings", async () => {
    await signIn("superadmin");
    const target = await createTestUser();
    const ok = await role.PATCH(req(`/admin/users/${target.id}/role`, { method: "PATCH", body: { role: "admin" } }), ctx(target.id));
    expect(await ok.json()).toEqual({ id: target.id, email: target.email, role: "admin" });

    const bad = await role.PATCH(req(`/admin/users/${target.id}/role`, { method: "PATCH", body: { role: "owner" } }), ctx(target.id));
    expect(await bad.json()).toEqual({ success: false, error: "Invalid role. Must be: user, admin, superadmin" });
  });

  it("ban: takes effect on the user's next request; admins can't be banned", async () => {
    await signIn("admin");
    const target = await createTestUser();
    const staff = await createTestUser({ role: "admin" });

    expect((await ban.PATCH(req(`/admin/users/${target.id}/ban`, { method: "PATCH", body: { isBanned: true } }), ctx(target.id))).status).toBe(200);
    const noBool = await ban.PATCH(req(`/admin/users/${target.id}/ban`, { method: "PATCH", body: { isBanned: "yes" } }), ctx(target.id));
    expect(await noBool.json()).toEqual({ success: false, error: "isBanned must be a boolean" });
    const staffRes = await ban.PATCH(req(`/admin/users/${staff.id}/ban`, { method: "PATCH", body: { isBanned: true } }), ctx(staff.id));
    expect(await staffRes.json()).toEqual({ success: false, error: "Cannot ban admin users" });

    verifyToken.mockResolvedValue({ sub: target.clerkId });
    expect((await me.GET(req("/user/me"), routeCtx)).status).toBe(403);
  });

  it("preferences: overrides the switches, 400 when none are valid", async () => {
    await signIn("admin");
    const target = await createTestUser();
    const ok = await preferences.PATCH(req(`/admin/users/${target.id}/preferences`, { method: "PATCH", body: { promotions: false } }), ctx(target.id));
    expect(await ok.json()).toMatchObject({ promotions: false });

    const none = await preferences.PATCH(req(`/admin/users/${target.id}/preferences`, { method: "PATCH", body: { language: "en" } }), ctx(target.id));
    expect(await none.json()).toEqual({ success: false, error: "No valid preference fields provided" });
  });
});

describe("DELETE /api/admin/users/:id", () => {
  it("deletes the Clerk account, then soft-deletes the user", async () => {
    await signIn("superadmin");
    const target = await createTestUser();
    deleteUser.mockResolvedValue({});

    const res = await user.DELETE(req(`/admin/users/${target.id}`, { method: "DELETE" }), ctx(target.id));

    expect(await res.json()).toEqual({ success: true });
    expect(deleteUser).toHaveBeenCalledWith(target.clerkId);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("DELETED");
    expect((await auditFor(target.id)).map((r) => r.action)).toEqual(["user.delete"]);
  });

  it("a Clerk 404 counts as done; other Clerk errors are 502 and nothing is deleted", async () => {
    await signIn("superadmin");
    const [gone, kept] = [await createTestUser(), await createTestUser()];

    deleteUser.mockRejectedValueOnce(new ClerkAPIResponseError("Not Found", { data: [], status: 404 }));
    expect((await user.DELETE(req(`/admin/users/${gone.id}`, { method: "DELETE" }), ctx(gone.id))).status).toBe(200);

    deleteUser.mockRejectedValueOnce(new ClerkAPIResponseError("Server Error", { data: [], status: 500 }));
    const failed = await user.DELETE(req(`/admin/users/${kept.id}`, { method: "DELETE" }), ctx(kept.id));
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ success: false, error: "Failed to delete user from auth provider" });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: kept.id } })).status).toBe("ACTIVE");
  });

  it("refuses yourself and admins, without calling Clerk", async () => {
    const me_ = await signIn("superadmin");
    const staff = await createTestUser({ role: "admin" });
    const self = await user.DELETE(req(`/admin/users/${me_.id}`, { method: "DELETE" }), ctx(me_.id));
    expect(await self.json()).toEqual({ success: false, error: "Cannot delete yourself" });
    const admin = await user.DELETE(req(`/admin/users/${staff.id}`, { method: "DELETE" }), ctx(staff.id));
    expect(await admin.json()).toEqual({ success: false, error: "Cannot delete admin users" });
    expect(deleteUser).not.toHaveBeenCalled();
  });
});

describe("stats, trends, audit log, search", () => {
  it("answer with the old shapes", async () => {
    const admin = await signIn("admin");
    const target = await createTestUser();
    await ban.PATCH(req(`/admin/users/${target.id}/ban`, { method: "PATCH", body: { isBanned: true } }), ctx(target.id));

    expect(await (await stats.GET(req("/admin/stats"), routeCtx)).json()).toMatchObject({ onlineUsers: 0, totalUsers: expect.any(Number) });
    expect(await (await trends.GET(req("/admin/stats/trends?days=1"), routeCtx)).json()).toMatchObject({ days: 7, snapshots: expect.any(Array) });

    const log = await (await auditLog.GET(req(`/admin/audit-log?adminId=${admin.id}`), routeCtx)).json();
    expect(log).toMatchObject({ total: 1, logs: [{ action: "user.ban", targetId: target.id, admin: { email: admin.email } }] });

    expect(await (await search.GET(req("/admin/search?q=x"), routeCtx)).json()).toEqual({ users: [] });
    const found = await (await search.GET(req(`/admin/search?q=${target.clerkId}`), routeCtx)).json();
    expect(found.users.map((u: { id: string }) => u.id)).toEqual([target.id]);
  });
});
