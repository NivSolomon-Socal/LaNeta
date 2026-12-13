import { z } from "zod";

export const envSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().min(1),
  TELEGRAM_WEBHOOK_PATH_SECRET: z.string().min(1),
  TELEGRAM_WEBHOOK_HEADER_SECRET: z.string().min(1),
  BOT_PUBLIC_URL: z.url(),
  /** Not used by the bot yet. */
  BOT_AREA_SECRET: z.string().min(8).optional(),
  /** Affiliate URL base for the "Apostar Caliente" buttons. */
  CALIENTE_AFFILIATE_URL: z.url(),
  /** Affiliate URL base for the "Apostar Winner" buttons. */
  WINNER_TRACKING_URL: z.url(),
  /** The La Neta API (`apps/api`): events, hot games and odds come from its sports routes. */
  LANETA_API_URL: z.url(),
  /** Sent as X-API-Key so the bot's calls skip the API's per-IP rate limit (the API's INTERNAL_API_KEY). */
  INTERNAL_API_KEY: z.string().min(1).optional(),
  /** Page that redirects to a tracked affiliate link, used to give a new user a clickId/network (laneta-server's ORGANIC_URL). */
  ORGANIC_URL: z.url().optional(),
  /** Public site URL, only used in the fallback request's User-Agent. */
  SITE_URL: z.url().default("https://laneta.up.railway.app"),
  POSTHOG_API_KEY: z.string().min(1).optional(),
  POSTHOG_HOST: z.url().optional(),
  LOG_LEVEL: z.string().default("info"),
  PORT: z.coerce.number().int().default(3003),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  BOT_MODE: z.enum(["longpoll", "webhook"]).default("longpoll"),
});

export type Env = z.infer<typeof envSchema>;

/** Parses an environment, reading an empty value (`KEY=` in a .env file) as unset. */
export function parseEnv(raw: Record<string, string | undefined>): Env {
  return envSchema.parse(Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== "")));
}

let cached: Env | null = null;
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
