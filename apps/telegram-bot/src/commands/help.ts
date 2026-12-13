import type { BotContext } from "../types";
import { t } from "../i18n";

export async function handleHelp(ctx: BotContext) {
  const lines = [t("help.title"), "", t("help.commands"), "", t("help.privacy_link", { url: "https://laneta.example/privacy-policy" })];
  await ctx.reply(lines.join("\n"));
}
