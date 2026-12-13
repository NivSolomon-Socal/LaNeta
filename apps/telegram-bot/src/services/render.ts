import { InlineKeyboard } from "grammy";
import { t } from "../i18n";
import { buildAffiliateUrl } from "../lib/affiliate";
import { getWinnerOdds } from "../lib/competitor-odds";

const SPORT_EMOJI: Record<string, string> = {
  futbol: "⚽",
  basketball: "🏀",
  tennis: "🎾",
  box: "🥊",
  americano: "🏈",
  baseball: "⚾",
};

export interface EventInput {
  id: string;
  sport: string;
  name: string;
  startTime: string;
  league?: string | undefined;
  home?: number | null | undefined;
  draw?: number | null | undefined;
  away?: number | null | undefined;
}

export interface RenderCtx {
  clickId?: string | null | undefined;
  network?: string | null | undefined;
  calienteBase: string;
  winnerBase: string;
  now: Date;
  ageSeconds: number;
  isSaved?: boolean;
  /** "hot" for a card opened from /hot, so a save re-reads the hot list; default: the event's sport. */
  scope?: string;
}

export interface RenderedCard {
  text: string;
  keyboard: InlineKeyboard;
}

function fmtTime(iso: string) {
  const d = new Date(iso);
  const opts: Intl.DateTimeFormatOptions = { timeZone: "America/Mexico_City" };
  return {
    weekday: new Intl.DateTimeFormat("es-MX", { ...opts, weekday: "short" }).format(d),
    dayMonth: new Intl.DateTimeFormat("es-MX", { ...opts, day: "numeric", month: "short" }).format(d),
    time: new Intl.DateTimeFormat("es-MX", { ...opts, hour: "2-digit", minute: "2-digit", hour12: false }).format(d),
    tz: "CST",
  };
}

function fmtAge(s: number): string {
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h`;
}

/** Decimal odds with the implied win probability, e.g. `1.42 (70%)`; a dash when missing. */
function fmtOddsWithProb(odds: number | null | undefined): string {
  if (!odds || odds <= 1) return "-";
  return `${odds.toFixed(2)} (${Math.round(100 / odds)}%)`;
}

export function renderEventCard(ev: EventInput, c: RenderCtx): RenderedCard {
  const emoji = SPORT_EMOJI[ev.sport] ?? "🏟";
  const { weekday, dayMonth, time, tz } = fmtTime(ev.startTime);

  // Mirrors laneta-client: Caliente keeps the base odds, Winner is boosted for
  // ~20% of events and shaved for the rest. The best of the two is shown first,
  // with the "mejor cuota" badge.
  const { odds: winner, isBest } = getWinnerOdds(ev.id, ev.sport, ev.home ?? null, ev.draw ?? null, ev.away ?? null);

  const calienteRow = t("card.odds.caliente", {
    home: fmtOddsWithProb(ev.home),
    draw: fmtOddsWithProb(ev.draw),
    away: fmtOddsWithProb(ev.away),
  });
  const winnerRow = t("card.odds.winner", {
    home: fmtOddsWithProb(winner.home),
    draw: fmtOddsWithProb(winner.draw),
    away: fmtOddsWithProb(winner.away),
  });

  const lines: string[] = [
    `${emoji} ${ev.name}`,
    t("card.start", { weekday, dayMonth, time, tz, league: ev.league ?? "" }),
    "",
  ];
  if (isBest) {
    lines.push(`${winnerRow}  ${t("card.winner.best")}`, calienteRow);
  } else {
    lines.push(calienteRow, winnerRow);
  }
  lines.push("", t("card.footer.fresh", { age: fmtAge(c.ageSeconds) }));

  const calienteUrl = buildAffiliateUrl({ base: c.calienteBase, clickId: c.clickId, network: c.network });
  const winnerUrl = buildAffiliateUrl({ base: c.winnerBase, clickId: c.clickId, network: c.network });

  // The scope is in the save callback so the watchlist can re-fetch the event's name and start time.
  const saveCallback = `wl:${c.isSaved ? "rm" : "add"}:${c.scope ?? ev.sport}:${ev.id}`;

  const keyboard = new InlineKeyboard()
    .url(t("cta.bet", { provider: "Caliente" }), calienteUrl)
    .url(t("cta.bet", { provider: "Winner" }), winnerUrl)
    .row()
    .text(c.isSaved ? t("cta.unsave") : t("cta.save"), saveCallback);

  return { text: lines.join("\n"), keyboard };
}
