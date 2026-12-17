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

/** How long a view event is held back after it was sent for the same user and item. */
export const VIEW_EVENT_TTL_SECONDS = 600;

/**
 * Runs `send` only the first time `key` is seen within `ttlSeconds` (catalog rule 6:
 * view events go out at most once per user and item per window, since pages poll).
 * Fire and forget: never delays or fails the caller.
 */
export function onceEvery(client: ClaimClient | null, key: string, send: () => void, ttlSeconds = VIEW_EVENT_TTL_SECONDS): void {
  void claimOnce(client, `posthog:once:${key}`, ttlSeconds).then((first) => {
    if (first) send();
  });
}
