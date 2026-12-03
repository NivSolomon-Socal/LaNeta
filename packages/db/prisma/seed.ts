import "dotenv/config";
import { createPrismaClient } from "../src/client";
import { seedSubscriptions } from "../src/seed/subscriptions";

// Seeds only what auth needs today. Banned words, email templates and rewards
// seeds move here with their features.
const db = createPrismaClient();

try {
  await seedSubscriptions(db);
  console.log("Seeded subscriptions");
} finally {
  await db.$disconnect();
}
