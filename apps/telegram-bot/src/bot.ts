import { Bot } from "grammy";
import { autoRetry } from "@grammyjs/auto-retry";
import { getEnv } from "./env";
import type { BotContext, BotState } from "./types";
import { userUpsert } from "./middleware/userUpsert";
import { rateLimit } from "./middleware/rateLimit";
import { posthogCommand } from "./middleware/posthog";
import { onBotError } from "./middleware/error";
import { handleStart } from "./commands/start";
import { handleHot } from "./commands/hot";
import { makeSportHandler, type SportCode } from "./commands/sport";
import { handlePagination } from "./callbacks/pagination";
import { handleWatchlist } from "./commands/watchlist";
import { handleWatchlistToggle } from "./callbacks/watchlistToggle";
import { handleHelp } from "./commands/help";
import { handleStop } from "./commands/stop";
import { handlePrivacy } from "./commands/privacy";
import { handleSettings } from "./commands/settings";
import { handleMenu } from "./commands/menu";
import { handlePrivacyDelete } from "./callbacks/privacyDelete";
import { handleEventDetail } from "./callbacks/eventDetail";
import { t } from "./i18n";
import { logger } from "./logger";

/**
 * Spanish and English command aliases per sport. The menu lists the Spanish
 * ones; the English ones stay registered so users of the older help text don't hit a dead command.
 */
const SPORT_COMMANDS: Array<{ aliases: string[]; sport: SportCode }> = [
  { aliases: ["futbol"], sport: "futbol" },
  { aliases: ["basquet", "basketball"], sport: "basketball" },
  { aliases: ["tenis", "tennis"], sport: "tennis" },
  { aliases: ["box", "boxeo"], sport: "box" },
  { aliases: ["americano"], sport: "americano" },
  { aliases: ["beisbol", "baseball"], sport: "baseball" },
];

export function buildBot(token = getEnv().TELEGRAM_BOT_TOKEN): Bot<BotContext> {
  const bot = new Bot<BotContext>(token);
  bot.api.config.use(autoRetry());

  bot.use((ctx, next) => {
    ctx.state ??= {} as BotState;
    return next();
  });
  bot.use(userUpsert);
  bot.use(rateLimit({ perMinute: 20, perHour: 60 }));
  bot.use(posthogCommand);

  bot.catch(onBotError);
  bot.command("start", handleStart);
  bot.command("menu", handleMenu);
  bot.command("hot", handleHot);

  for (const { aliases, sport } of SPORT_COMMANDS) {
    bot.command(aliases, makeSportHandler(sport));
  }

  // Taps on the persistent reply keyboard arrive as plain text: route them like the slash commands.
  bot.hears(t("kbd.futbol"), makeSportHandler("futbol"));
  bot.hears(t("kbd.basketball"), makeSportHandler("basketball"));
  bot.hears(t("kbd.tennis"), makeSportHandler("tennis"));
  bot.hears(t("kbd.box"), makeSportHandler("box"));
  bot.hears(t("kbd.americano"), makeSportHandler("americano"));
  bot.hears(t("kbd.baseball"), makeSportHandler("baseball"));
  bot.hears(t("kbd.watchlist"), handleWatchlist);
  bot.hears(t("kbd.settings"), handleSettings);

  bot.callbackQuery(/^page:/, handlePagination);
  bot.callbackQuery("noop", (ctx) => ctx.answerCallbackQuery());
  bot.callbackQuery(/^ev:/, handleEventDetail);
  bot.command("watchlist", handleWatchlist);
  bot.callbackQuery(/^wl:/, handleWatchlistToggle);
  bot.command("help", handleHelp);
  bot.command("stop", handleStop);
  bot.command("privacy", handlePrivacy);
  bot.command("settings", handleSettings);
  bot.callbackQuery("pr:delete", handlePrivacyDelete);

  bot.on("message:text", async (ctx) => {
    if (!ctx.message.text.startsWith("/")) await ctx.reply(t("fallback.no_text"));
  });

  return bot;
}

/** Fills Telegram's blue "Menu" button with the Spanish command list. Failures are logged, they don't stop the boot. */
export async function setBotCommands(bot: Bot<BotContext>): Promise<void> {
  try {
    await bot.api.setMyCommands([
      { command: "hot", description: "🔥 Partidos calientes" },
      { command: "futbol", description: "⚽ Fútbol — próximos" },
      { command: "basquet", description: "🏀 Básquet — próximos" },
      { command: "tenis", description: "🎾 Tenis — próximos" },
      { command: "americano", description: "🏈 Americano — próximos" },
      { command: "box", description: "🥊 Box — próximos" },
      { command: "beisbol", description: "⚾ Béisbol — próximos" },
      { command: "watchlist", description: "⭐ Mis partidos guardados" },
      { command: "menu", description: "📋 Mostrar menú" },
      { command: "settings", description: "⚙️ Ajustes" },
      { command: "help", description: "❓ Ayuda" },
      { command: "privacy", description: "🔒 Privacidad" },
      { command: "stop", description: "🛑 Dejar de recibir" },
    ]);
  } catch (e) {
    logger.warn(`[boot] setMyCommands failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
