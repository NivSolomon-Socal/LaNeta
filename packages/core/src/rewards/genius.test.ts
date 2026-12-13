import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@laneta/db";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  CREDITED_RETENTION_DAYS,
  PENDING_REPLAY_DAYS,
  creditGeniusConversion,
  creditPendingGeniusConversions,
  deleteExpiredGeniusPendingConversions,
  extractClickId,
} from "./genius";
import { cleanupUsers, db, newUser } from "./test-utils";

afterEach(async () => {
  await cleanupUsers();
  await db.geniusPendingConversion.deleteMany({ where: { clickId: { startsWith: "click_" } } });
});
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
    expect(await creditGeniusConversion(`click_${randomUUID()}`, "caliente_signup", db)).toEqual({ matched: false, queued: true });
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
    expect(await creditGeniusConversion(clickId, "caliente_signup", db)).toEqual({ matched: false, queued: true });
  });

  it("a banned user doesn't match and earns nothing", async () => {
    const { user, clickId } = await userWithClick();
    await db.user.update({ where: { id: user.id }, data: { isBanned: true } });
    expect(await creditGeniusConversion(clickId, "caliente_fd", db)).toEqual({ matched: false, queued: true });
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it("with two users on one click id the oldest ACTIVE one is credited", async () => {
    const clickId = `click_${randomUUID()}`;
    const [older, newer] = [await newUser(), await newUser()];
    await db.user.update({ where: { id: older.id }, data: { clickId, createdAt: new Date(Date.now() - 86_400_000) } });
    await db.user.update({ where: { id: newer.id }, data: { clickId } });
    expect(await creditGeniusConversion(clickId, "caliente_signup", db)).toMatchObject({ matched: true, userId: older.id });
  });
});

describe("a postback before the user has the click id", () => {
  const pending = async (clickId: string) =>
    (await db.geniusPendingConversion.findMany({ where: { clickId } })).sort((a, b) => a.conversion.localeCompare(b.conversion));

  it("is kept once per click id and conversion, and credited when the user gets the click id", async () => {
    const user = await newUser();
    const clickId = `click_${randomUUID()}`;

    expect(await creditGeniusConversion(clickId, "caliente_signup", db)).toEqual({ matched: false, queued: true });
    expect(await creditGeniusConversion(clickId, "caliente_signup", db)).toEqual({ matched: false, queued: true });
    expect(await creditGeniusConversion(clickId, "caliente_fd", db)).toEqual({ matched: false, queued: true });
    expect((await pending(clickId)).map((r) => [r.conversion, r.creditedAt])).toEqual([
      ["caliente_fd", null],
      ["caliente_signup", null],
    ]);

    expect(await creditPendingGeniusConversions(user.id, db)).toEqual([]); // no click id yet
    await db.user.update({ where: { id: user.id }, data: { clickId } });
    expect((await creditPendingGeniusConversions(user.id, db)).sort()).toEqual(["caliente_fd", "caliente_signup"]);

    expect((await db.userPoints.findUniqueOrThrow({ where: { userId: user.id } })).totalPoints.toString()).toBe("8");
    const rows = await pending(clickId);
    expect(rows.every((r) => r.userId === user.id && r.creditedAt instanceof Date)).toBe(true);

    // Once only: a second replay and a later postback award nothing more.
    expect(await creditPendingGeniusConversions(user.id, db)).toEqual([]);
    expect(await creditGeniusConversion(clickId, "caliente_signup", db)).toEqual({ matched: true, userId: user.id, awarded: false });
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(2);
  });

  it("parallel replays credit once", async () => {
    const { user, clickId } = await (async () => {
      const u = await newUser();
      const c = `click_${randomUUID()}`;
      await creditGeniusConversion(c, "caliente_fd", db);
      await db.user.update({ where: { id: u.id }, data: { clickId: c } });
      return { user: u, clickId: c };
    })();
    const results = await Promise.all(Array.from({ length: 5 }, () => creditPendingGeniusConversions(user.id, db)));
    expect(results.flat()).toEqual(["caliente_fd"]);
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(1);
    expect((await pending(clickId))[0]!.creditedAt).toBeInstanceOf(Date);
  });

  it("is not credited to a banned user, nor to a newer user sharing the click id", async () => {
    const [clickId, bannedClickId] = [`click_${randomUUID()}`, `click_${randomUUID()}`];
    await creditGeniusConversion(clickId, "caliente_fd", db);
    await creditGeniusConversion(bannedClickId, "caliente_fd", db);
    const [older, newer, banned] = [await newUser(), await newUser(), await newUser()];
    await db.user.update({ where: { id: older.id }, data: { clickId, createdAt: new Date(Date.now() - 86_400_000) } });
    await db.user.update({ where: { id: newer.id }, data: { clickId } });
    await db.user.update({ where: { id: banned.id }, data: { clickId: bannedClickId, isBanned: true } });

    expect(await creditPendingGeniusConversions(banned.id, db)).toEqual([]);
    expect(await creditPendingGeniusConversions(newer.id, db)).toEqual([]);
    expect(await creditPendingGeniusConversions(older.id, db)).toEqual(["caliente_fd"]);
  });

  it("stays pending while the task is switched off, and is credited once it is on again", async () => {
    const clickId = `click_${randomUUID()}`;
    await creditGeniusConversion(clickId, "caliente_fd", db);
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { clickId } });

    await db.rewardTask.update({ where: { type: "caliente_fd" }, data: { isActive: false } });
    try {
      expect(await creditPendingGeniusConversions(user.id, db)).toEqual([]);
      expect((await pending(clickId))[0]!.creditedAt).toBeNull();
    } finally {
      await db.rewardTask.update({ where: { type: "caliente_fd" }, data: { isActive: true } });
    }

    expect(await creditPendingGeniusConversions(user.id, db)).toEqual(["caliente_fd"]);
    expect((await pending(clickId))[0]!.creditedAt).toBeInstanceOf(Date);
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(1);
  });

  it("an already credited conversion is marked done without a second award", async () => {
    const { user, clickId } = await (async () => {
      const u = await newUser();
      const c = `click_${randomUUID()}`;
      await creditGeniusConversion(c, "caliente_signup", db); // queued
      await db.user.update({ where: { id: u.id }, data: { clickId: c } });
      return { user: u, clickId: c };
    })();
    await creditGeniusConversion(clickId, "caliente_signup", db); // matched now: awarded directly
    expect(await creditPendingGeniusConversions(user.id, db)).toEqual([]); // dedup key exists
    expect((await pending(clickId))[0]!.creditedAt).toBeInstanceOf(Date);
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(1);
  });

  it("a click id whose oldest user is banned has no owner: a newer user sharing it is not credited", async () => {
    const clickId = `click_${randomUUID()}`;
    const [banned, newer] = [await newUser(), await newUser()];
    await db.user.update({ where: { id: banned.id }, data: { clickId, isBanned: true, createdAt: new Date(Date.now() - 86_400_000) } });
    await db.user.update({ where: { id: newer.id }, data: { clickId } });

    expect(await creditGeniusConversion(clickId, "caliente_fd", db)).toEqual({ matched: false, queued: true });
    expect(await creditPendingGeniusConversions(newer.id, db)).toEqual([]);
    expect(await creditPendingGeniusConversions(banned.id, db)).toEqual([]);
    expect(await db.pointTransaction.count({ where: { userId: { in: [banned.id, newer.id] } } })).toBe(0);
    expect((await pending(clickId))[0]!.creditedAt).toBeNull();
  });
});

describe("time limits of the queue", () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
  const row = (clickId: string, conversion: "caliente_signup" | "caliente_fd" = "caliente_fd") =>
    db.geniusPendingConversion.findUniqueOrThrow({ where: { clickId_conversion: { clickId, conversion } } });

  it("a postback older than the replay window is not credited; a repeated postback starts the window again", async () => {
    const clickId = `click_${randomUUID()}`;
    await creditGeniusConversion(clickId, "caliente_fd", db);
    await db.geniusPendingConversion.updateMany({ where: { clickId }, data: { createdAt: daysAgo(PENDING_REPLAY_DAYS + 1) } });
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { clickId } });

    expect(await creditPendingGeniusConversions(user.id, db)).toEqual([]);
    expect((await row(clickId)).creditedAt).toBeNull();

    // Genius sends another postback for an expired row: the window starts again.
    const other = `click_${randomUUID()}`;
    await creditGeniusConversion(other, "caliente_fd", db);
    await db.geniusPendingConversion.updateMany({ where: { clickId: other }, data: { createdAt: daysAgo(PENDING_REPLAY_DAYS + 1) } });
    await creditGeniusConversion(other, "caliente_fd", db);
    expect((Date.now() - (await row(other)).createdAt.getTime()) / 86_400_000).toBeLessThan(1);
    const late = await newUser();
    await db.user.update({ where: { id: late.id }, data: { clickId: other } });
    expect(await creditPendingGeniusConversions(late.id, db)).toEqual(["caliente_fd"]);
  });

  it("a postback just inside the replay window is still credited", async () => {
    const clickId = `click_${randomUUID()}`;
    await creditGeniusConversion(clickId, "caliente_signup", db);
    await db.geniusPendingConversion.updateMany({ where: { clickId }, data: { createdAt: daysAgo(PENDING_REPLAY_DAYS - 1) } });
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { clickId } });
    expect(await creditPendingGeniusConversions(user.id, db)).toEqual(["caliente_signup"]);
  });

  it("the cleanup deletes credited rows after the retention and uncredited rows after the window, nothing else", async () => {
    const id = () => `click_${randomUUID()}`;
    const [oldCredited, freshCredited, oldPending, freshPending] = [id(), id(), id(), id()] as [string, string, string, string];
    for (const clickId of [oldCredited, freshCredited, oldPending, freshPending]) await creditGeniusConversion(clickId, "caliente_fd", db);
    const u = await newUser();
    await db.geniusPendingConversion.updateMany({ where: { clickId: oldCredited }, data: { userId: u.id, creditedAt: daysAgo(CREDITED_RETENTION_DAYS + 1) } });
    await db.geniusPendingConversion.updateMany({ where: { clickId: freshCredited }, data: { userId: u.id, creditedAt: daysAgo(CREDITED_RETENTION_DAYS - 1), createdAt: daysAgo(400) } });
    await db.geniusPendingConversion.updateMany({ where: { clickId: oldPending }, data: { createdAt: daysAgo(PENDING_REPLAY_DAYS + 1) } });

    const result = await deleteExpiredGeniusPendingConversions(db);
    // Other tests' leftovers are cleaned too, so count at least ours.
    expect(result.credited).toBeGreaterThanOrEqual(1);
    expect(result.expired).toBeGreaterThanOrEqual(1);
    const left = (await db.geniusPendingConversion.findMany({ where: { clickId: { in: [oldCredited, freshCredited, oldPending, freshPending] } } })).map((r) => r.clickId).sort();
    expect(left).toEqual([freshCredited, freshPending].sort());
    expect(await deleteExpiredGeniusPendingConversions(db)).toEqual({ credited: 0, expired: 0 });
  });
});

describe("queries when nothing is pending", () => {
  /** A client that records "model.operation" for every query it runs. */
  function counting() {
    const ops: string[] = [];
    const client = db.$extends({
      query: {
        $allOperations({ model, operation, args, query }) {
          if (model) ops.push(`${model}.${operation}`);
          return query(args);
        },
      },
    }) as unknown as PrismaClient;
    return { client, ops };
  }

  it("one query with the click id at hand, two without; no owner lookup", async () => {
    const user = await newUser();
    const clickId = `click_${randomUUID()}`;
    await db.user.update({ where: { id: user.id }, data: { clickId } });

    const known = counting();
    expect(await creditPendingGeniusConversions(user.id, known.client, clickId)).toEqual([]);
    expect(known.ops).toEqual(["GeniusPendingConversion.findMany"]);

    const read = counting();
    expect(await creditPendingGeniusConversions(user.id, read.client)).toEqual([]);
    expect(read.ops).toEqual(["User.findUnique", "GeniusPendingConversion.findMany"]);
  });

  it("no click id: nothing is queried when the caller knows it is empty; the owner is looked up only when something is pending", async () => {
    const user = await newUser();
    const none = counting();
    expect(await creditPendingGeniusConversions(user.id, none.client, null)).toEqual([]);
    expect(await creditPendingGeniusConversions(user.id, none.client, "")).toEqual([]);
    expect(none.ops).toEqual([]);

    const clickId = `click_${randomUUID()}`;
    await creditGeniusConversion(clickId, "caliente_fd", db);
    await db.user.update({ where: { id: user.id }, data: { clickId } });
    const pending = counting();
    expect(await creditPendingGeniusConversions(user.id, pending.client, clickId)).toEqual(["caliente_fd"]);
    expect(pending.ops.slice(0, 2)).toEqual(["GeniusPendingConversion.findMany", "User.findFirst"]);
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(1);
  });

  it("a known click id credits the same as a read one", async () => {
    const clickId = `click_${randomUUID()}`;
    await creditGeniusConversion(clickId, "caliente_signup", db);
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { clickId } });
    expect(await creditPendingGeniusConversions(user.id, db, clickId)).toEqual(["caliente_signup"]);
    expect(await creditPendingGeniusConversions(user.id, db, clickId)).toEqual([]);
  });
});
