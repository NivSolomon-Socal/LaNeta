import { buildBot, setBotCommands } from "./bot";
import { createBotServer } from "./server";
import { getEnv } from "./env";
import { logger } from "./logger";
import { shutdownPosthog } from "./posthog";
import { closeSharedRedisClient } from "@laneta/redis";
import { prisma } from "./lib/db";

async function main() {
  const env = getEnv();
  const bot = buildBot();
  const server = createBotServer(bot);

  void setBotCommands(bot);

  if (env.BOT_MODE === "webhook") {
    logger.info(`[boot] webhook mode at ${env.BOT_PUBLIC_URL}/telegram/webhook/<secret>`);
  } else {
    logger.info("[boot] long-poll mode");
    void bot.start();
  }

  server.listen(env.PORT, () => logger.info(`[boot] listening on :${env.PORT} (mode=${env.BOT_MODE})`));

  const shutdown = async () => {
    logger.info("[shutdown] stopping");
    server.close();
    if (env.BOT_MODE === "longpoll") await bot.stop();
    await Promise.allSettled([shutdownPosthog(), closeSharedRedisClient(), prisma.$disconnect()]);
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
