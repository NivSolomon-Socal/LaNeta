import { getEnv } from "../src/env";
import { logger } from "../src/logger";

/** Registers the webhook URL and its secrets with Telegram. Run it after each deploy that changes them. */
async function main() {
  const env = getEnv();
  const url = `${env.BOT_PUBLIC_URL}/telegram/webhook/${env.TELEGRAM_WEBHOOK_PATH_SECRET}`;
  const api = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`;

  const resp = await fetch(api, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url, secret_token: env.TELEGRAM_WEBHOOK_HEADER_SECRET, drop_pending_updates: false }),
  });
  const body = (await resp.json()) as { ok?: boolean };
  logger.info(`[rotate-webhook] setWebhook → ${JSON.stringify(body)}`);
  if (!body.ok) process.exit(1);
}

main().catch((e) => {
  logger.error(`[rotate-webhook] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
