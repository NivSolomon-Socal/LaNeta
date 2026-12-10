import type { NextFunction } from "grammy";
import { getRedis, type RedisClient } from "../lib/redis";
import { logger } from "../logger";
import type { BotContext } from "../types";

/**
 * Per-user limits (updates per minute and per hour), counted in Redis. Over the
 * limit the update is dropped silently. Without Redis, or while it is down, nothing is limited.
 */
export function rateLimit(opts: { perMinute: number; perHour: number; redis?: () => RedisClient | null }) {
  const redisClient = opts.redis ?? getRedis;
  return async (ctx: BotContext, next: NextFunction) => {
    const id = ctx.from?.id;
    const redis = redisClient();
    if (!id || !redis) return next();

    const minKey = `bot:rate:min:${id}`;
    const hourKey = `bot:rate:hour:${id}`;
    let m: number;
    let h: number;
    try {
      [m, h] = await Promise.all([redis.incr(minKey), redis.incr(hourKey)]);
      if (m === 1) await redis.expire(minKey, 60);
      if (h === 1) await redis.expire(hourKey, 3600);
    } catch (e) {
      logger.warn(`[rateLimit] redis unavailable, not limiting: ${e instanceof Error ? e.message : String(e)}`);
      return next();
    }
    if (m > opts.perMinute || h > opts.perHour) {
      logger.warn(`[rateLimit] drop user=${id} m=${m} h=${h}`);
      return;
    }
    await next();
  };
}
