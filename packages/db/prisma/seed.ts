import "dotenv/config";
import { createPrismaClient } from "../src/client";
import { seedBannedWords } from "../src/seed/banned-words";
import { seedSubscriptions } from "../src/seed/subscriptions";

// Seeds what the ported features need. Email templates and rewards seeds
// move here with their features.
const db = createPrismaClient();

try {
  await seedSubscriptions(db);
  console.log("Seeded subscriptions");
  await seedBannedWords(db);
  console.log("Seeded banned words");
} finally {
  await db.$disconnect();
}
