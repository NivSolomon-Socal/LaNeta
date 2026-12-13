import { GrammyError, type BotError } from "grammy";
import { prisma } from "../lib/db";
import { logger } from "../logger";
import { capture } from "../posthog";
import { t } from "../i18n";
import type { BotContext } from "../types";

export async function onBotError(err: BotError<BotContext>) {
  const ctx = err.ctx;
  const e = err.error;

  // The user blocked the bot: remember it and stay quiet.
  if (e instanceof GrammyError && /blocked/i.test(e.description)) {
    if (ctx.from) {
      await prisma.telegramUser.updateMany({
        where: { telegramId: BigInt(ctx.from.id) },
        data: { isBlocked: true },
      });
      capture({
        distinctId: String(ctx.from.id),
        event: "bot_message_blocked",
        properties: { code: e.error_code },
      });
    }
    return;
  }

  logger.error(`[bot-error] ${e instanceof Error ? e.message : String(e)}`);
  try {
    await ctx.reply(t("error.generic"));
  } catch {
    /* the user may be unreachable */
  }
}
