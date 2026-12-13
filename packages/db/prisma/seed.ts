import "dotenv/config";
import { createPrismaClient } from "../src/client";
import { seedBannedWords } from "../src/seed/banned-words";
import { seedRewards } from "../src/seed/rewards";
import { seedSubscriptions } from "../src/seed/subscriptions";

// Seeds what the ported features need. Email templates seeds move here with their feature.
const db = createPrismaClient();

try {
  await seedSubscriptions(db);
  console.log("Seeded subscriptions");
  await seedBannedWords(db);
  console.log("Seeded banned words");
  await seedRewards(db);
  console.log("Seeded reward tasks and stations");
} finally {
  await db.$disconnect();
}
