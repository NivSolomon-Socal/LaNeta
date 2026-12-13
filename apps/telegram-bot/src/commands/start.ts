import type { BotContext } from "../types";
import { parseDeepLink, derivedAreaFromDeepLink } from "../services/deepLink";
import { persistentKeyboard } from "../services/persistentKeyboard";
import { prisma } from "../lib/db";
import { fetchClickFallback } from "../lib/affiliate";
import { logger } from "../logger";
import { capture } from "../posthog";
import { t } from "../i18n";

export async function handleStart(ctx: BotContext) {
  const payload = typeof ctx.match === "string" ? ctx.match : "";
  const link = parseDeepLink(payload);
  const area = derivedAreaFromDeepLink(link);

  const user = ctx.state.user;
  // /start also brings back a user who sent /stop.
  const updates: { area?: string; clickId?: string; network?: string; isBlocked?: boolean } = {};
  if (user.isBlocked) updates.isBlocked = false;
  if (!user.area) updates.area = area;

  // A user who came without a tracked link still gets a clickId, so their bet buttons are attributed.
  if (!user.clickId || !user.network) {
    try {
      const { clickId, network } = await fetchClickFallback();
      updates.clickId = clickId;
      updates.network = network;
    } catch (e) {
      logger.warn(`[start] clickFallback failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (Object.keys(updates).length > 0) {
    await prisma.telegramUser.update({ where: { id: user.id }, data: updates });
  }

  capture({
    distinctId: String(ctx.from?.id ?? "unknown"),
    event: "bot_start",
    properties: {
      payload_kind: link.kind,
      is_new: ctx.state.isNewUser,
      area: updates.area ?? user.area ?? area,
      language: user.languageCode,
    },
  });

  await ctx.reply(`${t("welcome.title")}\n\n${t("welcome.body")}`, { reply_markup: persistentKeyboard() });
}
