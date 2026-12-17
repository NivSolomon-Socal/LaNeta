import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";
const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const { GET } = await import("./route");

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});

const replies = (id: string, query = "") =>
  GET(new Request(`http://localhost/api/comments/${id}/replies${query}`), { params: Promise.resolve({ id }) });

afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("GET /api/comments/:id/replies", () => {
  it("pages active replies oldest first, without a session", async () => {
    const user = await createTestUser();
    const parent = await testDb.comment.create({ data: { eventId: "ev_replies", userId: user.id, content: "top" } });
    const base = Date.now() - 60_000;
    for (let i = 0; i < 3; i += 1) {
      await testDb.comment.create({
        data: { eventId: "ev_replies", userId: user.id, content: `r${i}`, parentId: parent.id, createdAt: new Date(base + i * 1_000) },
      });
    }

    const first = await replies(parent.id, "?limit=2");
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.data.replies.map((r: { content: string }) => r.content)).toEqual(["r0", "r1"]);
    expect(body.data).toMatchObject({ hasMore: true, nextCursor: body.data.replies[1].id });
    expect(body.data.replies[0].user).toMatchObject({ id: user.id });

    const second = await (await replies(parent.id, `?limit=2&cursor=${body.data.nextCursor}`)).json();
    expect(second).toMatchObject({ success: true, data: { hasMore: false, nextCursor: null } });
    expect(second.data.replies).toHaveLength(1);
  });

  it("marks replies the signed-in user liked", async () => {
    const user = await createTestUser();
    const fan = await createTestUser();
    const parent = await testDb.comment.create({ data: { eventId: "ev_replies_liked", userId: user.id, content: "top" } });
    const liked = await testDb.comment.create({ data: { eventId: "ev_replies_liked", userId: user.id, content: "a", parentId: parent.id, createdAt: new Date(Date.now() - 2_000) } });
    await testDb.comment.create({ data: { eventId: "ev_replies_liked", userId: user.id, content: "b", parentId: parent.id, createdAt: new Date(Date.now() - 1_000) } });
    await testDb.commentLike.create({ data: { commentId: liked.id, userId: fan.id } });

    verifyToken.mockResolvedValue({ sub: fan.clerkId });
    const res = await GET(
      new Request(`http://localhost/api/comments/${parent.id}/replies`, { headers: { authorization: "Bearer valid" } }),
      { params: Promise.resolve({ id: parent.id }) },
    );
    expect((await res.json()).data.replies.map((r: { isLiked: boolean }) => r.isLiked)).toEqual([true, false]);
    expect((await (await replies(parent.id)).json()).data.replies.map((r: { isLiked: boolean }) => r.isLiked)).toEqual([false, false]);
  });

  it("400 for a malformed cursor", async () => {
    const res = await replies(randomUUID(), "?cursor=bad");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Invalid cursor" });
  });

  it("404 for a missing or removed parent", async () => {
    const user = await createTestUser();
    const removed = await testDb.comment.create({ data: { eventId: "ev_replies", userId: user.id, content: "x", status: "removed" } });
    for (const id of [removed.id, randomUUID(), "nope"]) {
      expect((await replies(id)).status).toBe(404);
    }
  });
});
