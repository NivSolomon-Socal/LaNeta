import { Redis } from "ioredis";
import { testRedisUrl } from "./test-redis-url";

// Fail early with a clear message if Redis isn't running, then start from an empty test database.
export default async function setup() {
  const url = testRedisUrl();
  const client = new Redis(url, { lazyConnect: true, connectTimeout: 2_000, maxRetriesPerRequest: 0, retryStrategy: () => null });
  try {
    await client.connect();
    await client.flushdb();
  } catch (error) {
    throw new Error(`Redis isn't reachable at ${url} (start it with: brew services start redis): ${(error as Error).message}`);
  } finally {
    client.disconnect();
  }
}
