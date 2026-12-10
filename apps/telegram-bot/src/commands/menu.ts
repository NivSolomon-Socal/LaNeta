import type { BotContext } from "../types";
import { persistentKeyboard } from "../services/persistentKeyboard";
import { t } from "../i18n";

/** Shows the persistent reply keyboard again (the user may have dismissed it). */
export async function handleMenu(ctx: BotContext) {
  await ctx.reply(t("menu.prompt"), { reply_markup: persistentKeyboard() });
}
