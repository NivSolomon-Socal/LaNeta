import { getSharedRedisClient, pingRedis } from "@laneta/redis";

export type RedisStatus = "ok" | "down" | "disabled";

// "disabled" when REDIS_URL isn't set. The API keeps working without Redis
// (cache misses, per-instance rate limits), so this never fails the health check.
export async function checkRedis(): Promise<RedisStatus> {
  const client = getSharedRedisClient();
  if (!client) return "disabled";
  return pingRedis(client);
}
