import { getSharedRedisClient, pingRedis } from "@laneta/redis";

export type RedisStatus = "ok" | "down" | "disabled";

// "disabled" when REDIS_URL isn't set, "down" when it's set but unreachable.
// The API keeps working either way (cache misses, rate limits counted per
// instance), so this never fails the health check.
export async function checkRedis(): Promise<RedisStatus> {
  const client = getSharedRedisClient();
  if (!client) return "disabled";
  return pingRedis(client);
}
