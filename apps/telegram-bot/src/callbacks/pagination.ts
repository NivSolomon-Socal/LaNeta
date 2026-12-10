import type { BotContext } from "../types";
import { renderSportPage, SPORT_CODES, type SportCode } from "../commands/sport";

export async function handlePagination(ctx: BotContext) {
  const m = /^page:([a-z]+):(\d+)$/.exec(ctx.callbackQuery?.data ?? "");
  if (!m || !SPORT_CODES.has(m[1]!)) {
    await ctx.answerCallbackQuery();
    return;
  }
  await ctx.answerCallbackQuery();
  await renderSportPage(ctx, m[1] as SportCode, parseInt(m[2]!, 10));
}
