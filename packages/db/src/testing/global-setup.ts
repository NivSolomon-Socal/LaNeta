import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createPrismaClient } from "../client";
import { seedRewards } from "../seed/rewards";
import { seedSubscriptions } from "../seed/subscriptions";
import { testDatabaseUrl } from "./test-db-url";

const DB_PACKAGE_DIR = fileURLToPath(new URL("../..", import.meta.url));

// Vitest globalSetup: migrate and seed the test database, and point DATABASE_URL
// at it so code under test that uses the shared `prisma` client hits the test DB.
export default async function setup() {
  const url = testDatabaseUrl();
  process.env.DATABASE_URL = url;

  execSync("pnpm exec prisma migrate deploy", {
    cwd: DB_PACKAGE_DIR,
    env: { ...process.env, DATABASE_URL: url },
    stdio: "inherit",
  });

  const db = createPrismaClient(url);
  try {
    await seedSubscriptions(db);
    await seedRewards(db);
  } finally {
    await db.$disconnect();
  }
}
