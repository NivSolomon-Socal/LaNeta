import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { webhookCallback, type Bot } from "grammy";
import { getEnv } from "./env";
import { logger } from "./logger";
import { prisma } from "./lib/db";
import { getRedis, pingRedis } from "./lib/redis";
import type { BotContext } from "./types";

const WEBHOOK_PREFIX = "/telegram/webhook/";

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** GET /healthz: 200 when Postgres answers (with whether Redis does too), 503 otherwise. */
export async function handleHealth(res: ServerResponse) {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const redis = (await pingRedis(getRedis())) === "ok";
    json(res, 200, { ok: true, redis });
  } catch (e) {
    json(res, 503, { ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * The bot's HTTP server: /healthz, and in webhook mode the Telegram webhook.
 * The webhook is protected twice: the secret in its path (anything else is a
 * 404) and the secret header Telegram sends, which grammY checks.
 */
export function createBotServer(bot: Bot<BotContext>, mode: "longpoll" | "webhook" = getEnv().BOT_MODE): Server {
  const env = getEnv();
  const handler = mode === "webhook" ? webhookCallback(bot, "http", { secretToken: env.TELEGRAM_WEBHOOK_HEADER_SECRET }) : null;

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "").split("?")[0] ?? "";

    if (req.method === "GET" && path === "/healthz") {
      void handleHealth(res);
      return;
    }

    if (handler && req.method === "POST" && path.startsWith(WEBHOOK_PREFIX)) {
      if (!sameSecret(path.slice(WEBHOOK_PREFIX.length), env.TELEGRAM_WEBHOOK_PATH_SECRET)) {
        logger.warn("[webhook] path-secret mismatch");
        res.writeHead(404).end();
        return;
      }
      handler(req, res).catch((e: unknown) => {
        logger.error(`[webhook] ${e instanceof Error ? e.message : String(e)}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }

    res.writeHead(404).end();
  });
}
