import type { BotContext } from "../types";
import { prisma } from "../lib/db";
import { t } from "../i18n";

/** Deletes the user and their data; their bet clicks stay, without the link to them. */
export async function handlePrivacyDelete(ctx: BotContext) {
  const userId = ctx.state.user.id;
  await prisma.botClick.updateMany({ where: { telegramUserId: userId }, data: { telegramUserId: null } });
  await prisma.telegramUser.delete({ where: { id: userId } });
  await ctx.answerCallbackQuery();
  await ctx.reply(t("privacy.deleted"));
}
