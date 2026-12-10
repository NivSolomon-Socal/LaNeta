import type { BotContext } from "../types";
import { prisma } from "../lib/db";
import { t } from "../i18n";

/** Stops messages to this user (isBlocked); /start brings them back. */
export async function handleStop(ctx: BotContext) {
  await prisma.telegramUser.update({ where: { id: ctx.state.user.id }, data: { isBlocked: true } });
  await ctx.reply(t("stop.confirmed"));
}
