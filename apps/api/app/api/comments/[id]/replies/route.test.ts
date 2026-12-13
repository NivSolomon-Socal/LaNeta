import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";
import { GET } from "./route";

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
