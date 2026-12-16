import { prisma, type EmailTemplateType, type PrismaClient } from "@laneta/db";

// Ported from laneta-server services/email/templateOverrides.js.

const CACHE_TTL_SECONDS = 60;
const CACHE_PREFIX = "email_template:";

export const templateCacheKey = (type: string) => `${CACHE_PREFIX}${type}`;

/** The slice of @laneta/redis's Cache that overrides need (it never throws). */
export interface OverrideCache {
  getJson<T>(key: string): Promise<T | null>;
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  del(key: string): Promise<boolean>;
}

export interface TemplateOverrides {
  subject: string;
  introHtml: string | null;
  outroHtml: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
  variables: unknown;
}

// In-process fallback for when no shared cache is given or Redis is down.
const memory = new Map<string, { value: TemplateOverrides | null; expires: number }>();

/**
 * The admin-edited overrides for a system template, or null when there is no
 * active row (or the database fails). Cached 60 s in `cache` (Redis) when given,
 * else in-process. A Redis outage just means a read from the database.
 * Note: a cached "no overrides" (null) is not distinguishable from a miss, so
 * it is only cached in-process (the Cache contract never stores null).
 */
export async function getOverrides(
  type: EmailTemplateType,
  options: { cache?: OverrideCache | null; db?: PrismaClient } = {},
): Promise<TemplateOverrides | null> {
  const key = templateCacheKey(type);
  const { cache, db = prisma } = options;

  if (cache) {
    const cached = await cache.getJson<TemplateOverrides>(key);
    if (cached) return cached;
  }
  const entry = memory.get(key);
  if (entry && entry.expires > Date.now()) return entry.value;

  let row;
  try {
    row = await db.emailTemplate.findUnique({ where: { type } });
  } catch (error) {
    console.error("[email-templates] override read failed:", (error as Error).message);
    return null;
  }

  const value: TemplateOverrides | null =
    row && row.isActive
      ? {
          subject: row.subject,
          introHtml: row.introHtml,
          outroHtml: row.outroHtml,
          ctaText: row.ctaText,
          ctaUrl: row.ctaUrl,
          variables: row.variables,
        }
      : null;

  if (value && cache) await cache.setJson(key, value, CACHE_TTL_SECONDS);
  else memory.set(key, { value, expires: Date.now() + CACHE_TTL_SECONDS * 1000 });
  return value;
}

/**
 * Drops a template from the in-process cache and from `cache` (Redis) when given.
 * Never throws: a Redis failure only means stale entries live out their 60 s.
 */
export async function clearOverrideCache(type: string, cache?: Pick<OverrideCache, "del"> | null): Promise<void> {
  memory.delete(templateCacheKey(type));
  if (!cache) return;
  try {
    await cache.del(templateCacheKey(type));
  } catch (error) {
    console.error("[email-templates] cache invalidate failed:", (error as Error).message);
  }
}
