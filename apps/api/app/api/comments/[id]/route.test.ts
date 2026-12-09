import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const effects = vi.hoisted(() => ({ queueModeration: vi.fn(), awardPoints: vi.fn(), emit: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/comment-effects", () => ({ commentEffects: effects }));

const { GET, DELETE } = await import("./route");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (id: string) => `http://localhost/api/comments/${id}`;
const get = (id: string) => GET(new Request(url(id)), ctx(id));
const del = (id: string, auth = true) =>
  DELETE(new Request(url(id), { method: "DELETE", headers: auth ? { authorization: "Bearer valid" } : {} }), ctx(id));
const signInAs = (clerkId: string) => verifyToken.mockResolvedValue({ sub: clerkId });

async function comment(userId: string, extra: { parentId?: string; content?: string } = {}) {
  return testDb.comment.create({ data: { eventId: "ev_route_test", userId, content: extra.content ?? "hola", parentId: extra.parentId } });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("GET /api/comments/:id", () => {
  it("returns the comment with its author and active replies, without a session", async () => {
    const user = await createTestUser();
    const parent = await comment(user.id);
    await comment(user.id, { parentId: parent.id, content: "reply" });
    const res = await get(parent.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      data: { id: parent.id, user: { id: user.id, clerkId: user.clerkId }, replies: [{ content: "reply" }] },
    });
  });

  it("404 for a removed, missing or malformed id", async () => {
    const user = await createTestUser();
    const removed = await comment(user.id);
    await testDb.comment.update({ where: { id: removed.id }, data: { status: "removed" } });
    for (const id of [removed.id, randomUUID(), "not-an-id"]) {
      const res = await get(id);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ success: false, error: "Comment not found" });
    }
  });
});

describe("DELETE /api/comments/:id", () => {
  it("401 without a session", async () => {
    expect((await del(randomUUID(), false)).status).toBe(401);
  });

  it("lets the author delete; the comment is removed", async () => {
    const user = await createTestUser();
    const c = await comment(user.id);
    signInAs(user.clerkId);
    const res = await del(c.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect((await testDb.comment.findUnique({ where: { id: c.id } }))?.status).toBe("removed");
  });

  it("403 for another user, 200 for an admin", async () => {
    const author = await createTestUser();
    const c = await comment(author.id);

    signInAs((await createTestUser()).clerkId);
    const forbidden = await del(c.id);
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ success: false, error: "Not authorized" });

    signInAs((await createTestUser({ role: "admin" })).clerkId);
    expect((await del(c.id)).status).toBe(200);
  });

  it("404 for a missing comment", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    expect((await del(randomUUID())).status).toBe(404);
    expect((await del("nope")).status).toBe(404);
  });
});

describe("DELETE /api/comments/:id side effects", () => {
  beforeEach(() => Object.values(effects).forEach((fn) => fn.mockClear()));

  it("sends comment:deleted after a delete, nothing when refused", async () => {
    const author = await createTestUser();
    const c = await comment(author.id);
    signInAs((await createTestUser()).clerkId);
    expect((await del(c.id)).status).toBe(403);
    expect(effects.emit).not.toHaveBeenCalled();

    signInAs(author.clerkId);
    expect((await del(c.id)).status).toBe(200);
    expect(effects.emit).toHaveBeenCalledWith("comments:ev_route_test", "comment:deleted", { commentId: c.id, parentId: null });
    expect(effects.track).toHaveBeenCalledWith(author.id, "comment_deleted", expect.objectContaining({ comment_id: c.id }));
  });
});
