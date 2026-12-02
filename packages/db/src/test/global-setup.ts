import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { testDatabaseUrl } from "./test-db-url";

// Bring the test database up to date with the migrations before any test runs.
export default function setup() {
  const url = testDatabaseUrl();
  execSync("pnpm exec prisma migrate deploy", {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "inherit",
  });
}
