import type { RedisClient } from "@laneta/redis";
import type { HotGame } from "./select";

/**
 * The hot games already alerted, per vendor. laneta-server got this for free: it
 * built the hot-games list itself, so the games it had just added were the new ones.
 * Now the sports service builds the list, and we remember which games we sent.
 */
export interface AlertedGamesStore {
  /** False until the first run recorded the games that were already listed. */
  isSeeded(): Promise<boolean>;
  markSeeded(): Promise<void>;
  /** Ids of games already alerted (or recorded by the first run). */
  alertedIds(): Promise<Set<string>>;
  /** Records games as alerted; forgets games that started more than a day ago. */
  add(games: Pick<HotGame, "id" | "start_time">[], now: Date): Promise<void>;
}

/** How long after a game starts its id is kept (it can't be picked again by then). */
export const ALERTED_KEEP_AFTER_START_MS = 24 * 60 * 60 * 1000;
/** Score for a game whose start time can't be read: kept for 8 days. */
const UNKNOWN_START_KEEP_MS = 8 * 24 * 60 * 60 * 1000;

function startScore(game: Pick<HotGame, "start_time">, now: Date): number {
  const start = new Date(game.start_time).getTime();
  return Number.isNaN(start) ? now.getTime() + UNKNOWN_START_KEEP_MS : start;
}

/**
 * Redis store: a sorted set `hot-games:alerted:<vendor>` (member: game id, score:
 * start time) and a marker key `hot-games:alerted:<vendor>:seeded`. The marker is
 * separate so a set emptied by pruning isn't mistaken for a first run.
 */
export function redisAlertedGamesStore(redis: RedisClient, vendor: string): AlertedGamesStore {
  const key = `hot-games:alerted:${vendor}`;
  const seededKey = `${key}:seeded`;
  return {
    async isSeeded() {
      return (await redis.exists(seededKey)) === 1;
    },
    async markSeeded() {
      await redis.set(seededKey, new Date().toISOString());
    },
    async alertedIds() {
      return new Set(await redis.zrange(key, 0, -1));
    },
    async add(games, now) {
      const pipeline = redis.multi();
      if (games.length > 0) pipeline.zadd(key, ...games.flatMap((game) => [startScore(game, now), game.id]));
      pipeline.zremrangebyscore(key, "-inf", `(${now.getTime() - ALERTED_KEEP_AFTER_START_MS}`);
      const results = await pipeline.exec();
      const failed = results?.find(([error]) => error);
      if (failed) throw failed[0];
    },
  };
}

/** In-memory store, for tests. */
export function memoryAlertedGamesStore(): AlertedGamesStore & { scores: Map<string, number> } {
  const scores = new Map<string, number>();
  let seeded = false;
  return {
    scores,
    async isSeeded() {
      return seeded;
    },
    async markSeeded() {
      seeded = true;
    },
    async alertedIds() {
      return new Set(scores.keys());
    },
    async add(games, now) {
      for (const game of games) scores.set(game.id, startScore(game, now));
      for (const [id, score] of scores) if (score < now.getTime() - ALERTED_KEEP_AFTER_START_MS) scores.delete(id);
    },
  };
}
