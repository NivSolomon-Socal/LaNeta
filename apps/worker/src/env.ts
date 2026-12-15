import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Local development: load apps/worker/.env.local into process.env, like Next.js does for
 * apps/api and apps/client. Variables already set in the shell win. In production (Cloud Run)
 * the variables come from the service, so the file is never read.
 * Called from load-env.ts, which index.ts imports first, so every module sees the values
 * when it loads. Does nothing under tests (NODE_ENV=test), so a developer's .env.local can't
 * point the test suite at the dev database.
 */
export function loadLocalEnv(file = resolve(process.cwd(), ".env.local"), env = process.env): boolean {
  if (env.NODE_ENV === "production" || env.NODE_ENV === "test" || !existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}
