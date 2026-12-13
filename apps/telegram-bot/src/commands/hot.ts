import type { BotContext } from "../types";
import { renderEventCard } from "../services/render";
import { buildEventListKeyboard } from "../services/eventList";
import { fetchEventOdds, getHotEvents } from "../services/events";
import { t } from "../i18n";
import { getEnv } from "../env";
import { capture } from "../posthog";
import { isEventSaved } from "../services/watchlist";

const HOT_LIMIT = 5;

async function topHot() {
  return (await getHotEvents()).slice(0, HOT_LIMIT);
}

export async function handleHot(ctx: BotContext) {
  const top = await topHot();
  if (top.length === 0) {
    await ctx.reply(t("hot.empty"));
    return;
  }
  await ctx.reply(t("hot.title"), { reply_markup: buildEventListKeyboard(top, "hot") });
}

/** One hot event's full card (`ev:hot:<eventId>`): re-reads the top list and finds the event by id. */
export async function renderHotEventDetail(ctx: BotContext, eventId: string) {
  const env = getEnv();
  const user = ctx.state.user;
  const baseEv = (await topHot()).find((e) => e.id === eventId);
  if (!baseEv) {
    await ctx.reply(t("hot.empty"));
    return;
  }
  // The hot list already carries odds; ask for them again only when they are missing.
  const needsOdds = baseEv.home == null && baseEv.draw == null && baseEv.away == null;
  const odds = needsOdds ? await fetchEventOdds(eventId) : { home: baseEv.home ?? null, draw: baseEv.draw ?? null, away: baseEv.away ?? null };
  const ev = { ...baseEv, ...odds };
  const card = renderEventCard(ev, {
    clickId: user.clickId,
    network: user.network,
    calienteBase: env.CALIENTE_AFFILIATE_URL,
    winnerBase: env.WINNER_TRACKING_URL,
    now: new Date(),
    ageSeconds: 60,
    isSaved: await isEventSaved(user.id, eventId),
    scope: "hot",
  });
  await ctx.reply(card.text, { reply_markup: card.keyboard, link_preview_options: { is_disabled: true } });
  capture({
    distinctId: String(ctx.from?.id),
    event: "affiliate_link_shown",
    properties: { event_id: ev.id, sport: ev.sport, source: "dm" },
  });
}
