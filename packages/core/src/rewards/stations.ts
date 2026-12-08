import { prisma, type PrismaClient, type RewardStation, type StationClaimStatus, type UserStation } from "@laneta/db";
import { getUserTotalPoints, lockUserPoints } from "./points";

export type StationStatus = StationClaimStatus | "locked";

/**
 * Active stations by points required, each with the user's status, plus the
 * next station still out of reach. `unlocked` is computed from the current
 * total; `status` is the user's UserStation status, else "available" or "locked".
 */
export async function getUserProgress(userId: string, db: PrismaClient = prisma) {
  const [totalPoints, stations, userStations] = await Promise.all([
    getUserTotalPoints(userId, db),
    db.rewardStation.findMany({ where: { isActive: true }, orderBy: { pointsRequired: "asc" } }),
    db.userStation.findMany({ where: { userId } }),
  ]);
  const byStation = new Map(userStations.map((us) => [us.stationId, us]));

  const items = stations.map((station) => {
    const userStation = byStation.get(station.id);
    const unlocked = totalPoints.gte(station.pointsRequired);
    const status: StationStatus = userStation?.status ?? (unlocked ? "available" : "locked");
    return {
      id: station.id,
      name: station.name,
      description: station.description,
      pointsRequired: station.pointsRequired,
      prizeName: station.prizeName,
      prizeDetails: station.prizeDetails,
      sortOrder: station.sortOrder,
      unlocked,
      status,
      unlockedAt: userStation?.unlockedAt ?? null,
      claimedAt: userStation?.claimedAt ?? null,
      fulfilledAt: userStation?.fulfilledAt ?? null,
    };
  });

  const next = items.find((s) => !s.unlocked);
  return {
    totalPoints,
    stations: items,
    nextStation: next
      ? {
          id: next.id,
          name: next.name,
          pointsRequired: next.pointsRequired,
          pointsRemaining: next.pointsRequired.minus(totalPoints),
          prizeName: next.prizeName,
        }
      : null,
  };
}

export type UserProgress = Awaited<ReturnType<typeof getUserProgress>>;

export type ClaimStationResult =
  | { status: "claimed"; userStation: UserStation & { station: RewardStation } }
  | { status: "not_unlocked" }
  // The station was deactivated after the user unlocked it.
  | { status: "not_available" }
  | { status: "already"; current: StationClaimStatus };

/**
 * Claims an unlocked station (available → claimed). No money moves here: an
 * admin approves the claim later. Runs under the user's points lock, so it
 * can't interleave with an award's station unlocks, and the status check is
 * part of the update, so two simultaneous claims can't both succeed
 * (laneta-server checked, then updated unconditionally). An inactive station
 * can't be claimed.
 *
 * A station the user's points already reach but that has no UserStation row
 * yet (added or reactivated after the user's last award) is unlocked here:
 * /progress shows it as available, so the claim must work (laneta-server
 * answered "Station not unlocked yet").
 */
export async function claimStation(userId: string, stationId: string, db: PrismaClient = prisma): Promise<ClaimStationResult> {
  return db.$transaction(async (tx): Promise<ClaimStationResult> => {
    await lockUserPoints(tx, userId);

    const where = { userId_stationId: { userId, stationId } };
    let userStation = await tx.userStation.findUnique({ where, include: { station: true } });
    if (!userStation) {
      const station = await tx.rewardStation.findUnique({ where: { id: stationId } });
      if (!station?.isActive) return { status: "not_unlocked" };
      const points = await tx.userPoints.findUnique({ where: { userId }, select: { totalPoints: true } });
      if (!points || points.totalPoints.lt(station.pointsRequired)) return { status: "not_unlocked" };
      userStation = await tx.userStation.create({
        data: { userId, stationId, status: "available", unlockedAt: new Date() },
        include: { station: true },
      });
    }
    if (userStation.status !== "available") return { status: "already", current: userStation.status };
    if (!userStation.station.isActive) return { status: "not_available" };

    const { count } = await tx.userStation.updateMany({
      where: { id: userStation.id, status: "available" },
      data: { status: "claimed", claimedAt: new Date() },
    });
    const current = await tx.userStation.findUniqueOrThrow({ where: { id: userStation.id }, include: { station: true } });
    if (count === 0) return { status: "already", current: current.status };
    return { status: "claimed", userStation: current };
  });
}
