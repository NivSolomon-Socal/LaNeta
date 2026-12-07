import "dotenv/config";
import { createPrismaClient } from "../src/client";
import { seedRewards } from "../src/seed/rewards";
import { seedSubscriptions } from "../src/seed/subscriptions";

// Idempotent: creates what's missing, never overwrites. Banned words and
// email templates seeds move here with their features.
const db = createPrismaClient();

try {
  await seedSubscriptions(db);
  console.log("Seeded subscriptions");
  await seedRewards(db);
  console.log("Seeded reward tasks and stations");
} finally {
  await db.$disconnect();
}
