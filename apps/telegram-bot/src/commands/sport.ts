import type { BotContext } from "../types";
import { renderEventCard } from "../services/render";
import { buildEventListKeyboard } from "../services/eventList";
import { fetchEventOdds, getSportEvents, SPORT_DAYS } from "../services/events";
import { t } from "../i18n";
import { getEnv } from "../env";
import { isEventSaved } from "../services/watchlist";

const PAGE_SIZE = 10;

export type SportCode = "futbol" | "basketball" | "tennis" | "box" | "americano" | "baseball";

export const SPORT_CODES: ReadonlySet<string> = new Set<SportCode>(["futbol", "basketball", "tennis", "box", "americano", "baseball"]);

export const SPORT_LABEL: Record<SportCode, string> = {
  futbol: "Fútbol",
  basketball: "Básquet",
  tennis: "Tenis",
  box: "Box",
  americano: "Americano",
  baseball: "Béisbol",
};

export function makeSportHandler(sport: SportCode) {
  return async (ctx: BotContext) => {
    await renderSportPage(ctx, sport, 1);
  };
}

/** A page of a sport's upcoming events, as buttons. A sport with no events (tennis, box) answers "no upcoming games". */
export async function renderSportPage(ctx: BotContext, sport: SportCode, page: number) {
  const events = await getSportEvents(sport, SPORT_DAYS);
  if (!events.length) {
    await ctx.reply(t("sport.empty", { sport: SPORT_LABEL[sport] }));
    return;
  }

  const total = Math.max(1, Math.ceil(events.length / PAGE_SIZE));
  const p = Math.max(1, Math.min(total, page));
  const slice = events.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);

  await ctx.reply(t("sport.title", { sport: SPORT_LABEL[sport] }), {
    reply_markup: buildEventListKeyboard(slice, sport, { sport, page: p, total }),
  });
}

/** One event's full card (`ev:<sport>:<eventId>`): re-reads the sport list, finds the event, then asks for its odds. */
export async function renderEventDetail(ctx: BotContext, sport: SportCode, eventId: string) {
  const env = getEnv();
  const user = ctx.state.user;
  const baseEv = (await getSportEvents(sport, SPORT_DAYS)).find((e) => e.id === eventId);
  if (!baseEv) {
    await ctx.reply(t("hot.empty"));
    return;
  }
  const odds = await fetchEventOdds(eventId);
  const card = renderEventCard(
    { ...baseEv, ...odds },
    {
      clickId: user.clickId,
      network: user.network,
      calienteBase: env.CALIENTE_AFFILIATE_URL,
      winnerBase: env.WINNER_TRACKING_URL,
      now: new Date(),
      ageSeconds: 60,
      isSaved: await isEventSaved(user.id, eventId),
    },
  );
  await ctx.reply(card.text, { reply_markup: card.keyboard, link_preview_options: { is_disabled: true } });
}
