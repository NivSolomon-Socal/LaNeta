import { getSharedRedisClient, type RedisClient } from "@laneta/redis";
import { ODDS_CHANGE_THRESHOLD, type OddsMovement } from "@laneta/core/odds-watchlist";

// A limit on how often one user gets an odds email, and the combining of the moves they
// missed. laneta-server had neither (and its odds email never sent at all, see
// email/odds-movement.ts), so a price that kept moving would mean an email every 30-minute
// run, up to 48 a day.
//
// A user gets at most one email per `minIntervalMs`. The moves of a run that is too soon are
// kept, and sent together with the next run's moves in one email: per selection the oldest
// "before" price (the one in the user's last email) and the newest "now" price, so a price
// that went up and came back down isn't emailed unless it reached the user's target.

/** One odds email per user every 3 hours, unless configured otherwise. */
export const DEFAULT_EMAIL_MIN_INTERVAL_MS = 3 * 60 * 60 * 1000;
/** Moves kept for a user who is too soon are dropped after this: older prices aren't news. */
export const PENDING_KEEP_MS = 24 * 60 * 60 * 1000;

const round = (value: number, decimals: number) => Number.parseFloat(value.toFixed(decimals));
const keyOf = (m: Pick<OddsMovement, "eventId" | "selectionName">) => `${m.eventId}\u0000${m.selectionName}`;

/**
 * Several moves of the same selection become one: the oldest `previousOdds`, the newest
 * `currentOdds`, the target reached if it was in any of them. `older` goes before `newer`.
 * The result keeps moves that net out small: they are the baseline for the next move.
 */
export function mergeMovements(older: OddsMovement[], newer: OddsMovement[]): OddsMovement[] {
  const merged = new Map<string, OddsMovement>();
  for (const move of [...older, ...newer]) {
    const earlier = merged.get(keyOf(move));
    if (!earlier) {
      merged.set(keyOf(move), { ...move });
      continue;
    }
    const change = move.currentOdds - earlier.previousOdds;
    merged.set(keyOf(move), {
      ...move,
      previousOdds: earlier.previousOdds,
      change: round(change, 2),
      changePercent: round((change / earlier.previousOdds) * 100, 1),
      targetHit: earlier.targetHit || move.targetHit,
    });
  }
  return [...merged.values()];
}

/** The moves worth an email: a net change of the alert threshold or more, or a target reached. */
export function significantMovements(movements: OddsMovement[]): OddsMovement[] {
  // Same float tolerance as checkOddsWatchlist: 2.00 → 2.15 is a move of 0.15.
  return movements.filter((m) => m.targetHit || Math.abs(m.currentOdds - m.previousOdds) >= ODDS_CHANGE_THRESHOLD - 1e-9);
}

export interface OddsEmailGate {
  /**
   * For a user whose offline moves of this run are `movements`:
   * - the moves to email now (the kept ones and these, combined), and the user is now marked as emailed;
   * - `null`: the user was emailed too recently; the moves are kept for the next time;
   * - `[]`: nothing worth an email: the moves netted out small. They are kept as the baseline, and the user isn't marked as emailed.
   */
  admit(userId: string, movements: OddsMovement[]): Promise<OddsMovement[] | null>;
  /** The email admitted for `movements` couldn't be queued: the user isn't marked as emailed, and the moves are kept. */
  release(userId: string, movements: OddsMovement[]): Promise<void>;
}

/** Where the gate remembers things. */
export interface GateStore {
  /** Marks the user as emailed for `ttlMs`; false when they already were. */
  claim(userId: string, ttlMs: number): Promise<boolean>;
  unclaim(userId: string): Promise<void>;
  getPending(userId: string): Promise<OddsMovement[]>;
  setPending(userId: string, movements: OddsMovement[], ttlMs: number): Promise<void>;
  clearPending(userId: string): Promise<void>;
}

export function createOddsEmailGate(store: GateStore, options: { minIntervalMs?: number } = {}): OddsEmailGate {
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_EMAIL_MIN_INTERVAL_MS;
  return {
    async admit(userId, movements) {
      const pending = await store.getPending(userId);
      const merged = mergeMovements(pending, movements);
      if (merged.length === 0) return [];
      const worthEmailing = significantMovements(merged);
      if (worthEmailing.length === 0) {
        await store.setPending(userId, merged, PENDING_KEEP_MS);
        return [];
      }
      if (!(await store.claim(userId, minIntervalMs))) {
        await store.setPending(userId, merged, PENDING_KEEP_MS);
        return null;
      }
      if (pending.length > 0) await store.clearPending(userId);
      return worthEmailing;
    },
    async release(userId, movements) {
      await store.unclaim(userId);
      await store.setPending(userId, movements, PENDING_KEEP_MS);
    },
  };
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Moves read back from the store; anything malformed is dropped. */
function readMovements(raw: string | null): OddsMovement[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is OddsMovement =>
        m !== null &&
        typeof m === "object" &&
        typeof (m as OddsMovement).eventId === "string" &&
        typeof (m as OddsMovement).selectionName === "string" &&
        typeof (m as OddsMovement).eventName === "string" &&
        isNumber((m as OddsMovement).previousOdds) &&
        isNumber((m as OddsMovement).currentOdds) &&
        isNumber((m as OddsMovement).change) &&
        isNumber((m as OddsMovement).changePercent) &&
        typeof (m as OddsMovement).targetHit === "boolean",
    );
  } catch {
    return [];
  }
}

const sentKey = (userId: string) => `odds-watchlist:email-sent:${userId}`;
const pendingKey = (userId: string) => `odds-watchlist:pending:${userId}`;

/** Redis store, shared by every worker: `odds-watchlist:email-sent:<userId>` (expires after the interval) and `odds-watchlist:pending:<userId>` (the kept moves, as JSON). */
export function redisGateStore(redis: RedisClient): GateStore {
  return {
    async claim(userId, ttlMs) {
      return (await redis.set(sentKey(userId), "1", "PX", Math.max(1, Math.round(ttlMs)), "NX")) === "OK";
    },
    async unclaim(userId) {
      await redis.del(sentKey(userId));
    },
    async getPending(userId) {
      return readMovements(await redis.get(pendingKey(userId)));
    },
    async setPending(userId, movements, ttlMs) {
      await redis.set(pendingKey(userId), JSON.stringify(movements), "PX", Math.max(1, Math.round(ttlMs)));
    },
    async clearPending(userId) {
      await redis.del(pendingKey(userId));
    },
  };
}

/** In-process store, for tests and for a worker without REDIS_URL (the limit then holds only until it restarts). */
export function memoryGateStore(now: () => number = Date.now): GateStore & { advance(ms: number): void } {
  let offset = 0;
  const clock = () => now() + offset;
  const sent = new Map<string, number>();
  const pending = new Map<string, { until: number; movements: OddsMovement[] }>();
  return {
    advance(ms) {
      offset += ms;
    },
    async claim(userId, ttlMs) {
      if ((sent.get(userId) ?? 0) > clock()) return false;
      sent.set(userId, clock() + ttlMs);
      return true;
    },
    async unclaim(userId) {
      sent.delete(userId);
    },
    async getPending(userId) {
      const kept = pending.get(userId);
      return kept && kept.until > clock() ? structuredClone(kept.movements) : [];
    },
    async setPending(userId, movements, ttlMs) {
      pending.set(userId, { until: clock() + ttlMs, movements: structuredClone(movements) });
    },
    async clearPending(userId) {
      pending.delete(userId);
    },
  };
}

let processStore: GateStore | undefined;

/** The gate a run uses by default: Redis (the shared client) when REDIS_URL is set, else in this process. */
export function defaultOddsEmailGate(minIntervalMs?: number): OddsEmailGate {
  const redis = getSharedRedisClient();
  return createOddsEmailGate(redis ? redisGateStore(redis) : (processStore ??= memoryGateStore()), { minIntervalMs });
}
