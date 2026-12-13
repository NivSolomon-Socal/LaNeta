import type { BotContext } from "../types";
import { prisma } from "../lib/db";
import { capture } from "../posthog";
import { resolveEvent } from "../services/events";
import { t } from "../i18n";

/**
 * Saves or removes a watchlist item. Callback shape: `wl:<add|rm>:<scope>:<eventId>`,
 * where `scope` is "hot" or a bot sport code, so an add can re-read the event's
 * name, sport and start time instead of saving a stub. The older
 * `wl:<add|rm>:<eventId>` (no scope) still works for messages already sent; its rows are stubs.
 */
export async function handleWatchlistToggle(ctx: BotContext) {
  const data = ctx.callbackQuery?.data ?? "";
  let scope: string | null = null;
  let action: "add" | "rm" | null = null;
  let eventId: string | null = null;

  const scoped = /^wl:(add|rm):([a-z]+):(.+)$/.exec(data);
  if (scoped) {
    action = scoped[1] as "add" | "rm";
    scope = scoped[2]!;
    eventId = scoped[3]!;
  } else {
    const legacy = /^wl:(add|rm):(.+)$/.exec(data);
    if (legacy) {
      action = legacy[1] as "add" | "rm";
      eventId = legacy[2]!;
    }
  }

  if (!action || !eventId) {
    await ctx.answerCallbackQuery();
    return;
  }

  const userId = ctx.state.user.id;

  if (action === "add") {
    let sport = "unknown";
    let eventName = "Partido guardado";
    let startTime = new Date();
    if (scope) {
      try {
        const ev = await resolveEvent(scope, eventId);
        if (ev) {
          sport = ev.sport;
          eventName = ev.name || eventName;
          const parsed = new Date(ev.startTime);
          if (!Number.isNaN(parsed.getTime())) startTime = parsed;
        }
      } catch {
        // Best effort: save the stub values.
      }
    }

    await prisma.telegramWatchlistItem.upsert({
      where: { telegramUserId_eventId: { telegramUserId: userId, eventId } },
      update: { sport, eventName, startTime },
      create: { telegramUserId: userId, eventId, sport, eventName, startTime },
    });
    capture({ distinctId: String(ctx.from?.id), event: "watchlist_add", properties: { eventId, sport } });
    await ctx.answerCallbackQuery({ text: t("watchlist.added") });
  } else {
    await prisma.telegramWatchlistItem.deleteMany({ where: { telegramUserId: userId, eventId } });
    capture({ distinctId: String(ctx.from?.id), event: "watchlist_remove", properties: { eventId } });
    await ctx.answerCallbackQuery({ text: t("watchlist.removed") });
  }
}
