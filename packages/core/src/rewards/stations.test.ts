import { afterAll, afterEach, describe, expect, it } from "vitest";
import { claimStation, getUserProgress } from "./stations";
import { formatProgress } from "./format";
import { cleanupUsers, db, newUser, setTotal, stationAt } from "./test-utils";

afterEach(cleanupUsers);
afterAll(() => db.$disconnect());

async function unlock(userId: string, pointsRequired: number, status: "available" | "claimed" | "rejected" | "fulfilled" = "available") {
  const station = await stationAt(pointsRequired);
  await db.userStation.create({ data: { userId, stationId: station.id, status, unlockedAt: new Date() } });
  return station;
}

describe("getUserProgress", () => {
  it("shows statuses by points required and the next station's distance", async () => {
    const user = await newUser();
    await setTotal(user.id, "120.5");
    await unlock(user.id, 100, "claimed");

    const progress = formatProgress(await getUserProgress(user.id, db));

    expect(progress.totalPoints).toBe(120.5);
    const seeded = progress.stations.filter((s) => [100, 300, 1000].includes(s.pointsRequired));
    expect(seeded.map((s) => [s.pointsRequired, s.status, s.unlocked])).toEqual([
      [100, "claimed", true],
      [300, "locked", false],
      [1000, "locked", false],
    ]);
    expect(progress.nextStation).toMatchObject({ pointsRequired: 300, pointsRemaining: 179.5, prizeName: "300 MXN prepaid card" });
  });

  it("a new user: zero points, nothing unlocked, next is the first station", async () => {
    const user = await newUser();
    const progress = formatProgress(await getUserProgress(user.id, db));
    expect(progress.totalPoints).toBe(0);
    expect(progress.nextStation).toMatchObject({ pointsRequired: 100, pointsRemaining: 100 });
  });

  it("hides inactive stations", async () => {
    const user = await newUser();
    const inactive = await db.rewardStation.create({ data: { name: "test hidden", pointsRequired: "250.41", isActive: false } });
    try {
      const progress = await getUserProgress(user.id, db);
      expect(progress.stations.map((s) => s.id)).not.toContain(inactive.id);
    } finally {
      await db.rewardStation.delete({ where: { id: inactive.id } });
    }
  });
});

describe("claimStation", () => {
  it("claims an unlocked station", async () => {
    const user = await newUser();
    const station = await unlock(user.id, 100);

    const result = await claimStation(user.id, station.id, db);

    expect(result.status).toBe("claimed");
    if (result.status !== "claimed") return;
    expect(result.userStation).toMatchObject({ status: "claimed", station: { id: station.id } });
    expect(result.userStation.claimedAt).toBeInstanceOf(Date);
  });

  it("refuses a station that isn't unlocked, or doesn't exist", async () => {
    const user = await newUser();
    expect(await claimStation(user.id, (await stationAt(300)).id, db)).toEqual({ status: "not_unlocked" });
    expect(await claimStation(user.id, "no-such-station", db)).toEqual({ status: "not_unlocked" });
  });

  it.each(["claimed", "rejected", "fulfilled"] as const)("refuses a station already %s", async (status) => {
    const user = await newUser();
    const station = await unlock(user.id, 100, status);
    expect(await claimStation(user.id, station.id, db)).toEqual({ status: "already", current: status });
  });

  it("refuses a station deactivated after it was unlocked", async () => {
    const user = await newUser();
    const inactive = await db.rewardStation.create({ data: { name: "test deactivated", pointsRequired: "250.43", isActive: false } });
    try {
      await db.userStation.create({ data: { userId: user.id, stationId: inactive.id, status: "available", unlockedAt: new Date() } });
      expect(await claimStation(user.id, inactive.id, db)).toEqual({ status: "not_available" });
    } finally {
      await db.rewardStation.delete({ where: { id: inactive.id } });
    }
  });

  it("two simultaneous claims: one claims, the other sees it claimed", async () => {
    const user = await newUser();
    const station = await unlock(user.id, 100);

    const results = await Promise.all([claimStation(user.id, station.id, db), claimStation(user.id, station.id, db)]);

    expect(results.map((r) => r.status).sort()).toEqual(["already", "claimed"]);
  });
});
