// Tests use Redis database 15 so they never touch dev data (database 0).
const DEFAULT_TEST_REDIS_URL = "redis://localhost:6379/15";

export function testRedisUrl(): string {
  const url = process.env.TEST_REDIS_URL?.trim() || DEFAULT_TEST_REDIS_URL;
  if (new URL(url).pathname !== "/15") {
    throw new Error(`Refusing to run tests against ${url}: TEST_REDIS_URL must use database 15`);
  }
  return url;
}
