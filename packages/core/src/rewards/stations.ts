import { prisma, type PrismaClient, type RewardStation, type StationClaimStatus, type UserStation } from "@laneta/db";
import { getUserTotalPoints } from "./points";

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
 * admin approves the claim later. The status check is part of the update, so
 * two simultaneous claims can't both succeed (laneta-server checked, then
 * updated unconditionally). An inactive station can't be claimed.
 */
export async function claimStation(userId: string, stationId: string, db: PrismaClient = prisma): Promise<ClaimStationResult> {
  const userStation = await db.userStation.findUnique({
    where: { userId_stationId: { userId, stationId } },
    include: { station: true },
  });
  if (!userStation) return { status: "not_unlocked" };
  if (userStation.status !== "available") return { status: "already", current: userStation.status };
  if (!userStation.station.isActive) return { status: "not_available" };

  const { count } = await db.userStation.updateMany({
    where: { id: userStation.id, status: "available" },
    data: { status: "claimed", claimedAt: new Date() },
  });
  const current = await db.userStation.findUniqueOrThrow({ where: { id: userStation.id }, include: { station: true } });
  if (count === 0) return { status: "already", current: current.status };
  return { status: "claimed", userStation: current };
}
