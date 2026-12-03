import type { PrismaClient } from "../generated/prisma/client";

// Same plans as laneta-server/prisma/seed.js. User creation needs the Free plan to exist.
export const DEFAULT_SUBSCRIPTIONS = [
  {
    name: "Free",
    description: "Free tier with basic features",
    type: "free",
    price: 0,
    durationDays: 0, // unlimited
  },
  {
    name: "Premium",
    description: "Premium tier with all features",
    type: "premium",
    price: 10,
    durationDays: 30,
  },
] as const;

// Idempotent: safe to run on every deploy and before tests.
export async function seedSubscriptions(db: PrismaClient): Promise<void> {
  for (const sub of DEFAULT_SUBSCRIPTIONS) {
    await db.subscription.upsert({
      where: { type: sub.type },
      update: {},
      create: sub,
    });
  }
}
