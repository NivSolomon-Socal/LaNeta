import type { BotContext } from "../types";
import { t } from "../i18n";

export async function handleSettings(ctx: BotContext) {
  await ctx.reply([t("settings.title"), "", t("settings.language"), "", t("help.commands")].join("\n"));
}
