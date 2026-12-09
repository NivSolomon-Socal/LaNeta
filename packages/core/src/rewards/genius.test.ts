import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { creditGeniusConversion, extractClickId } from "./genius";
import { cleanupUsers, db, newUser } from "./test-utils";

afterEach(cleanupUsers);
afterAll(() => db.$disconnect());

describe("extractClickId", () => {
  const q = (s: string) => extractClickId(new URLSearchParams(s));
  it.each([
    ["clickid=a1", "a1"],
    ["clickId=a2", "a2"],
    ["click_id=a3", "a3"],
    ["cid=a4", "a4"],
    ["subid=a5", "a5"],
    ["subid=z&clickid=first", "first"],
    ["clickid=%20%20spaced%20", "spaced"],
  ])("%s → %s", (query, expected) => expect(q(query)).toBe(expected));
  it.each(["", "secret=x", "clickid=", "clickid=%20%20"])("none for %j", (query) => expect(q(query)).toBeNull());
});

describe("creditGeniusConversion", () => {
  async function userWithClick() {
    const user = await newUser();
    const clickId = `click_${randomUUID()}`;
    await db.user.update({ where: { id: user.id }, data: { clickId } });
    return { user, clickId };
  }

  it("no match for an unknown click id", async () => {
    expect(await creditGeniusConversion(`click_${randomUUID()}`, "caliente_signup", db)).toEqual({ matched: false });
  });

  it("awards each conversion once, with its own task and points", async () => {
    const { user, clickId } = await userWithClick();

    expect(await creditGeniusConversion(clickId, "caliente_signup", db)).toEqual({ matched: true, userId: user.id, awarded: true });
    expect(await creditGeniusConversion(clickId, "caliente_signup", db)).toEqual({ matched: true, userId: user.id, awarded: false });
    expect(await creditGeniusConversion(clickId, "caliente_fd", db)).toEqual({ matched: true, userId: user.id, awarded: true });

    // Sorted by task type, not createdAt: two awards in the same millisecond would tie.
    const txs = (await db.pointTransaction.findMany({ where: { userId: user.id }, include: { task: true } })).sort((a, b) =>
      String(a.task?.type).localeCompare(String(b.task?.type)),
    );
    expect(txs.map((t) => [t.task?.type, t.points.toString(), t.description, t.dedupKey])).toEqual([
      ["caliente_fd", "5", "Caliente first deposit", `caliente_fd:${user.id}`],
      ["caliente_signup", "3", "Caliente signup", `caliente_signup:${user.id}`],
    ]);
    expect(txs[1]!.metadata).toEqual({ clickId, source: "genius_postback" });
    expect((await db.userPoints.findUniqueOrThrow({ where: { userId: user.id } })).totalPoints.toString()).toBe("8");
  });

  it("parallel postbacks award once", async () => {
    const { user, clickId } = await userWithClick();
    const results = await Promise.all(Array.from({ length: 5 }, () => creditGeniusConversion(clickId, "caliente_fd", db)));
    expect(results.filter((r) => r.matched && r.awarded)).toHaveLength(1);
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(1);
  });

  it("a deleted user doesn't match", async () => {
    const { user, clickId } = await userWithClick();
    await db.user.update({ where: { id: user.id }, data: { status: "DELETED" } });
    expect(await creditGeniusConversion(clickId, "caliente_signup", db)).toEqual({ matched: false });
  });
});
