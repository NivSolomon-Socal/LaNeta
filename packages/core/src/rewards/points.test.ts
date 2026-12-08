import { afterAll, afterEach, describe, expect, it } from "vitest";
import { awardPoints, getUserTotalPoints, getUserTransactions, isDedupKeyConflict } from "./points";
import { toPoints } from "./format";
import { addEarned, cleanupUsers, db, newUser, setTotal, stationAt, taskId } from "./test-utils";

afterEach(cleanupUsers);
afterAll(() => db.$disconnect());

const HOUR = 3_600_000;

describe("awardPoints", () => {
  it("records the transaction, adds to the total and returns both", async () => {
    const user = await newUser();

    const result = await awardPoints({ userId: user.id, taskType: "feedback", dedupKey: `feedback:${user.id}`, metadata: { text: "hello" } }, db);

    expect(result).not.toBeNull();
    expect(toPoints(result!.totalPoints)).toBe(0.1);
    expect(result!.transaction).toMatchObject({ userId: user.id, type: "earned", description: "Enviar feedback", dedupKey: `feedback:${user.id}`, metadata: { text: "hello" } });
    expect(toPoints(await getUserTotalPoints(user.id, db))).toBe(0.1);
  });

  it("adds exactly in decimals (0.2 + 0.1 = 0.3)", async () => {
    const user = await newUser();
    await setTotal(user.id, "0.2");

    const result = await awardPoints({ userId: user.id, taskType: "feedback" }, db);
    expect(result!.totalPoints.toFixed(2)).toBe("0.30");
  });

  it("skips an inactive task (referral is seeded inactive)", async () => {
    const user = await newUser();
    expect(await awardPoints({ userId: user.id, taskType: "referral" }, db)).toBeNull();
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it("skips a used dedup key", async () => {
    const user = await newUser();
    const key = `comment:test-${user.id}`;
    expect(await awardPoints({ userId: user.id, taskType: "social_follow", dedupKey: key }, db)).not.toBeNull();
    expect(await awardPoints({ userId: user.id, taskType: "social_follow", dedupKey: key }, db)).toBeNull();
  });

  it("stops at the per-user maximum (feedback: 1)", async () => {
    const user = await newUser();
    expect(await awardPoints({ userId: user.id, taskType: "feedback", dedupKey: `a:${user.id}` }, db)).not.toBeNull();
    expect(await awardPoints({ userId: user.id, taskType: "feedback", dedupKey: `b:${user.id}` }, db)).toBeNull();
  });

  it("respects the cooldown (comment: 1 hour)", async () => {
    const blocked = await newUser();
    await addEarned(blocked.id, "comment", new Date(Date.now() - HOUR + 60_000));
    expect(await awardPoints({ userId: blocked.id, taskType: "comment" }, db)).toBeNull();

    const allowed = await newUser();
    await addEarned(allowed.id, "comment", new Date(Date.now() - HOUR - 60_000));
    expect(await awardPoints({ userId: allowed.id, taskType: "comment" }, db)).not.toBeNull();
  });

  it("skips a deleted user", async () => {
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { status: "DELETED" } });
    expect(await awardPoints({ userId: user.id, taskType: "feedback" }, db)).toBeNull();
  });

  describe("concurrent awards: exactly one wins", () => {
    it("same task with a maximum of 1, different dedup keys", async () => {
      const user = await newUser();
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => awardPoints({ userId: user.id, taskType: "feedback", dedupKey: `fb:${user.id}:${i}` }, db)),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(toPoints(await getUserTotalPoints(user.id, db))).toBe(0.1);
    });

    it("same task inside its cooldown", async () => {
      const user = await newUser();
      const results = await Promise.all(Array.from({ length: 6 }, () => awardPoints({ userId: user.id, taskType: "comment" }, db)));
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it("same dedup key for different users (the unique index decides)", async () => {
      const [a, b, c] = [await newUser(), await newUser(), await newUser()];
      const key = `shared:${a.id}`;
      const results = await Promise.all([a, b, c].map((u) => awardPoints({ userId: u.id, taskType: "social_follow", dedupKey: key }, db)));
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await db.pointTransaction.count({ where: { dedupKey: key } })).toBe(1);
    });
  });

  describe("station unlocks", () => {
    it("unlocks a station at exactly its threshold", async () => {
      const user = await newUser();
      await setTotal(user.id, "99.9");

      const result = await awardPoints({ userId: user.id, taskType: "feedback" }, db);

      const station100 = await stationAt(100);
      expect(result!.unlockedStations.map((s) => s.id)).toEqual([station100.id]);
      expect(await db.userStation.findUnique({ where: { userId_stationId: { userId: user.id, stationId: station100.id } } })).toMatchObject({
        status: "available",
      });
    });

    it("unlocks every station reached in one award, skipping ones already unlocked", async () => {
      const user = await newUser();
      const [s100, s300] = [await stationAt(100), await stationAt(300)];
      await db.userStation.create({ data: { userId: user.id, stationId: s100.id, status: "claimed", unlockedAt: new Date() } });
      await setTotal(user.id, "299.9");

      const result = await awardPoints({ userId: user.id, taskType: "feedback" }, db);

      expect(result!.unlockedStations.map((s) => s.id)).toEqual([s300.id]);
      expect(await db.userStation.findUnique({ where: { userId_stationId: { userId: user.id, stationId: s100.id } } })).toMatchObject({
        status: "claimed",
      });
    });

    it("never unlocks an inactive station", async () => {
      const user = await newUser();
      const inactive = await db.rewardStation.create({ data: { name: "test inactive", pointsRequired: "250.37", isActive: false } });
      try {
        await setTotal(user.id, "299.9");
        const result = await awardPoints({ userId: user.id, taskType: "feedback" }, db);
        expect(result!.unlockedStations.map((s) => s.id)).not.toContain(inactive.id);
      } finally {
        await db.rewardStation.delete({ where: { id: inactive.id } });
      }
    });
  });
});

describe("getUserTransactions", () => {
  it("pages newest first with the task's type and name", async () => {
    const user = await newUser();
    await addEarned(user.id, "comment", new Date(Date.now() - 2 * HOUR));
    await addEarned(user.id, "feedback", new Date(Date.now() - HOUR));
    await addEarned(user.id, "social_follow");

    const first = await getUserTransactions(user.id, { page: 1, limit: 2 }, db);
    expect(first.transactions.map((t) => t.task?.type)).toEqual(["social_follow", "feedback"]);
    expect(first).toMatchObject({ total: 3, page: 1, limit: 2, totalPages: 2 });

    const second = await getUserTransactions(user.id, { page: 2, limit: 2 }, db);
    expect(second.transactions.map((t) => t.task?.name)).toEqual(["Comentar en un evento"]);
  });
});

describe("isDedupKeyConflict", () => {
  async function caught(write: () => Promise<unknown>): Promise<unknown> {
    try {
      await write();
    } catch (error) {
      return error;
    }
    throw new Error("expected the write to fail");
  }

  it("is true only for a duplicate PointTransaction.dedupKey", async () => {
    const user = await newUser();
    const data = { userId: user.id, taskId: await taskId("feedback"), type: "earned" as const, points: "0.1", dedupKey: `dup:${user.id}` };
    await db.pointTransaction.create({ data });
    expect(isDedupKeyConflict(await caught(() => db.pointTransaction.create({ data })))).toBe(true);
  });

  it("is false for any other unique violation, so awardPoints rethrows it", async () => {
    const user = await newUser();
    const station = await stationAt(100);
    const row = { userId: user.id, stationId: station.id, status: "available" as const };
    await db.userStation.create({ data: row });
    const error = await caught(() => db.userStation.create({ data: row }));
    expect((error as { code?: string }).code).toBe("P2002");
    expect(isDedupKeyConflict(error)).toBe(false);
  });

  it("is false for non-Prisma errors", () => {
    expect(isDedupKeyConflict(new Error("boom"))).toBe(false);
    expect(isDedupKeyConflict(null)).toBe(false);
  });
});
