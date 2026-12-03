import "dotenv/config";
import { userInfo } from "node:os";

// TEST_DATABASE_URL from .env, else the local Postgres user's laneta_test database.
export function testDatabaseUrl(): string {
  const url =
    process.env.TEST_DATABASE_URL ?? `postgresql://${userInfo().username}@localhost:5432/laneta_test`;
  if (!new URL(url).pathname.includes("test")) {
    throw new Error(`Refusing to run tests against a non-test database: ${new URL(url).pathname}`);
  }
  return url;
}
