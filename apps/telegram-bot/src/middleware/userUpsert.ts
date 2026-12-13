import type { NextFunction } from "grammy";
import { prisma } from "../lib/db";
import type { BotContext } from "../types";

/** Creates or refreshes the sender's TelegramUser and puts it in ctx.state. */
export async function userUpsert(ctx: BotContext, next: NextFunction) {
  const from = ctx.from;
  if (!from) return next();
  const telegramId = BigInt(from.id);

  const existing = await prisma.telegramUser.findUnique({ where: { telegramId } });
  const isNew = !existing;

  const user = await prisma.telegramUser.upsert({
    where: { telegramId },
    update: {
      username: from.username ?? null,
      firstName: from.first_name ?? "",
      lastName: from.last_name ?? "",
      languageCode: from.language_code ?? "es",
      lastSeenAt: new Date(),
    },
    create: {
      telegramId,
      username: from.username ?? null,
      firstName: from.first_name ?? "",
      lastName: from.last_name ?? "",
      languageCode: from.language_code ?? "es",
    },
  });

  ctx.state = { ...ctx.state, user, isNewUser: isNew };
  await next();
}
