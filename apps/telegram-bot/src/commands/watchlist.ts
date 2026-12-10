import { InlineKeyboard } from "grammy";
import type { BotContext } from "../types";
import { prisma } from "../lib/db";
import { t } from "../i18n";

export async function handleWatchlist(ctx: BotContext) {
  const items = await prisma.telegramWatchlistItem.findMany({
    where: { telegramUserId: ctx.state.user.id },
    orderBy: { startTime: "asc" },
  });
  if (!items.length) {
    await ctx.reply(t("watchlist.empty"));
    return;
  }

  await ctx.reply(t("watchlist.title"));
  for (const it of items) {
    const kb = new InlineKeyboard().text(t("cta.unsave"), `wl:rm:${it.eventId}`);
    await ctx.reply(`• ${it.eventName} — ${it.sport}\n${it.startTime.toISOString()}`, { reply_markup: kb });
  }
}
