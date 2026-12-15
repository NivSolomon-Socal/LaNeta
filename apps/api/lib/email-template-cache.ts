import { clearOverrideCache } from "@laneta/core/email-templates";
import { getSharedRedisClient, RedisCache } from "@laneta/redis";

/**
 * Drops a template's cached overrides (this process and Redis) after an admin
 * change. Without Redis, or while it is down, the shared cache entries just
 * expire within 60 s (laneta-server logged the failure and moved on too).
 */
export async function invalidateTemplateCache(type: string): Promise<void> {
  const redis = getSharedRedisClient();
  await clearOverrideCache(type, redis ? new RedisCache(redis) : null);
}
