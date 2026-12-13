import { InlineKeyboard } from "grammy";
import type { BotContext } from "../types";
import { t } from "../i18n";

export async function handlePrivacy(ctx: BotContext) {
  const kb = new InlineKeyboard().text(t("privacy.delete_button"), "pr:delete");
  await ctx.reply(t("privacy.intro"), { reply_markup: kb });
}
