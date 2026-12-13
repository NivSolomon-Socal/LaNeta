import { randomUUID } from "node:crypto";
import { createPrismaClient, Prisma, type RewardTaskType } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { createUserFromClerk } from "../users/service";

// Test-only helpers. Tests never change the seeded tasks or stations: other
// workspaces' tests use the same database at the same time.

export const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];

export async function newUser() {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const { user } = await createUserFromClerk(
    { clerkId, email: `${clerkId}@example.com`, firstName: "", lastName: "", imageUrl: "", signupMethod: "email" },
    db,
  );
  return user;
}

export async function cleanupUsers(): Promise<void> {
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
}

export async function setTotal(userId: string, points: string): Promise<void> {
  await db.userPoints.upsert({ where: { userId }, create: { userId, totalPoints: points }, update: { totalPoints: points } });
}

export async function taskId(type: RewardTaskType): Promise<string> {
  return (await db.rewardTask.findUniqueOrThrow({ where: { type } })).id;
}

/** An earned transaction written directly, e.g. backdated for cooldown tests. */
export async function addEarned(userId: string, type: RewardTaskType, createdAt = new Date()) {
  return db.pointTransaction.create({
    data: { userId, taskId: await taskId(type), type: "earned", points: new Prisma.Decimal("0.01"), createdAt },
  });
}

export async function stationAt(pointsRequired: number) {
  return db.rewardStation.findUniqueOrThrow({ where: { pointsRequired } });
}
