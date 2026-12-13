/** The part of ioredis used to claim a key. */
export interface ClaimClient {
  set(key: string, value: string, mode: "EX", seconds: number, nx: "NX"): Promise<unknown>;
}

/**
 * True for the first caller of `key` within `ttlSeconds` (Redis SET NX EX).
 * With no Redis, or when it fails, answers false: an event is skipped, never
 * repeated on every request.
 */
export async function claimOnce(client: ClaimClient | null, key: string, ttlSeconds: number): Promise<boolean> {
  if (!client) return false;
  try {
    return (await client.set(key, "1", "EX", ttlSeconds, "NX")) === "OK";
  } catch (error) {
    console.warn("[analytics] claim failed:", (error as Error).message);
    return false;
  }
}
