import type { RedisHealth } from "@laneta/core/admin-ops";
import { getSharedRedisClient, isRedisReady } from "@laneta/redis";

function infoValue(text: string, key: string): string | null {
  return text.match(new RegExp(`^${key}:(.+)$`, "m"))?.[1]?.trim() ?? null;
}

/** Redis details for GET /admin/system/health: not connected (also when REDIS_URL is unset), or version, clients and memory. */
export async function collectRedisHealth(): Promise<RedisHealth> {
  const client = getSharedRedisClient();
  if (!client || !isRedisReady(client)) return { connected: false };
  try {
    const [server, memory, clients] = await Promise.all([client.info("server"), client.info("memory"), client.info("clients")]);
    return {
      connected: true,
      version: infoValue(server, "redis_version"),
      connectedClients: infoValue(clients, "connected_clients"),
      usedMemory: infoValue(memory, "used_memory_human"),
    };
  } catch (error) {
    return { connected: true, error: error instanceof Error ? error.message : String(error) };
  }
}
