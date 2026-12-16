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

const list = (eventId: string, query = "") =>
  GET(new Request(`http://localhost/api/events/${eventId}/comments${query}`), { params: Promise.resolve({ eventId }) });

afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("GET /api/events/:eventId/comments", () => {
  it("lists active top-level comments newest first, with replies, without a session", async () => {
    const eventId = `ev_${randomUUID()}`;
    const user = await createTestUser();
    const base = Date.now() - 60_000;
    const old = await testDb.comment.create({ data: { eventId, userId: user.id, content: "old", createdAt: new Date(base) } });
    await testDb.comment.create({ data: { eventId, userId: user.id, content: "new", createdAt: new Date(base + 1_000), likesCount: 0 } });
    await testDb.comment.create({ data: { eventId, userId: user.id, content: "gone", status: "removed" } });
    await testDb.comment.create({ data: { eventId, userId: user.id, content: "reply", parentId: old.id } });
    await testDb.comment.update({ where: { id: old.id }, data: { likesCount: 5 } });

    const res = await list(eventId);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, data: { hasMore: false, nextCursor: null } });
    expect(body.data.comments.map((c: { content: string }) => c.content)).toEqual(["new", "old"]);
    expect(body.data.comments[1].replies).toMatchObject([{ content: "reply", user: { id: user.id } }]);

    const top = await (await list(eventId, "?sort=top")).json();
    expect(top.data.comments.map((c: { content: string }) => c.content)).toEqual(["old", "new"]);
  });

  it("pages with limit and cursor; an invalid limit falls back to 20", async () => {
    const eventId = `ev_${randomUUID()}`;
    const user = await createTestUser();
    for (let i = 0; i < 3; i += 1) await testDb.comment.create({ data: { eventId, userId: user.id, content: `c${i}` } });

    const first = await (await list(eventId, "?limit=2")).json();
    expect(first.data.comments).toHaveLength(2);
    expect(first.data.hasMore).toBe(true);
    const second = await (await list(eventId, `?limit=2&cursor=${first.data.nextCursor}`)).json();
    expect(second.data.comments).toHaveLength(1);

    const fallback = await list(eventId, "?limit=abc");
    expect(fallback.status).toBe(200);
    expect((await fallback.json()).data.comments).toHaveLength(3);
  });

  it("says which comments and replies the signed-in user liked; false without a valid session", async () => {
    const eventId = `ev_${randomUUID()}`;
    const author = await createTestUser();
    const fan = await createTestUser();
    const top = await testDb.comment.create({ data: { eventId, userId: author.id, content: "top" } });
    const reply = await testDb.comment.create({ data: { eventId, userId: author.id, content: "reply", parentId: top.id } });
    await testDb.commentLike.create({ data: { commentId: top.id, userId: fan.id } });
    await testDb.commentLike.create({ data: { commentId: reply.id, userId: fan.id } });

    verifyToken.mockResolvedValue({ sub: fan.clerkId });
    const signedIn = await GET(
      new Request(`http://localhost/api/events/${eventId}/comments`, { headers: { authorization: "Bearer valid" } }),
      { params: Promise.resolve({ eventId }) },
    );
    const body = await signedIn.json();
    expect(body.data.comments[0]).toMatchObject({ isLiked: true, replies: [{ isLiked: true }] });

    verifyToken.mockRejectedValue(new Error("bad token"));
    const badToken = await GET(
      new Request(`http://localhost/api/events/${eventId}/comments`, { headers: { authorization: "Bearer nope" } }),
      { params: Promise.resolve({ eventId }) },
    );
    expect(badToken.status).toBe(200);
    expect((await badToken.json()).data.comments[0]).toMatchObject({ isLiked: false, replies: [{ isLiked: false }] });
    expect((await (await list(eventId)).json()).data.comments[0].isLiked).toBe(false);
  });

  it("400 for a malformed cursor", async () => {
    const res = await list("ev_any", "?cursor=bad");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Invalid cursor" });
  });
});
