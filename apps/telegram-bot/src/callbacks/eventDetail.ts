import type { BotContext } from "../types";
import { renderEventDetail, SPORT_CODES, type SportCode } from "../commands/sport";
import { renderHotEventDetail } from "../commands/hot";

export async function handleEventDetail(ctx: BotContext) {
  const m = /^ev:([a-z]+):(.+)$/.exec(ctx.callbackQuery?.data ?? "");
  if (!m) {
    await ctx.answerCallbackQuery();
    return;
  }
  const [, scope, eventId] = m as unknown as [string, string, string];
  await ctx.answerCallbackQuery();
  if (scope === "hot") {
    await renderHotEventDetail(ctx, eventId);
    return;
  }
  if (SPORT_CODES.has(scope)) {
    await renderEventDetail(ctx, scope as SportCode, eventId);
  }
}
