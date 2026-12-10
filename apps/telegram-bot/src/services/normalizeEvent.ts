import type { NeutralHotGame, NeutralMarket, NeutralTopEvent } from "../lib/sports";
import type { EventInput } from "./render";
import type { Odds } from "../lib/competitor-odds";

/** The API's sport names (and the old vendor codes) → the bot's sport codes. */
const BOT_SPORT: Record<string, string> = {
  football: "futbol",
  soccer: "futbol",
  basketball: "basketball",
  tennis: "tennis",
  boxing: "box",
  american_football: "americano",
  baseball: "baseball",
  FOOT: "futbol",
  BASK: "basketball",
  TENN: "tennis",
  BOXI: "box",
  AMFO: "americano",
  BASE: "baseball",
};

export function toBotSport(sport: string | undefined): string {
  if (!sport) return "futbol";
  return BOT_SPORT[sport] ?? BOT_SPORT[sport.toUpperCase()] ?? sport;
}

const EMPTY: Odds = { home: null, draw: null, away: null };

const isDraw = (name: string) => /^(draw|empate|x)$/i.test(name.trim());

function positive(x: unknown): number | null {
  const n = typeof x === "string" ? parseFloat(x) : Number(x);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : null;
}

/**
 * Home / draw / away from the sport's main market (the match result): the draw
 * is the selection named "Draw", home and away are the others in order, so a
 * 2-way market (basketball, tennis) has no draw.
 */
export function pickOdds(markets: NeutralMarket[] | undefined): Odds {
  const main = [...(markets ?? [])]
    .filter((m) => m.type === "match_result")
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0];
  if (!main?.selections?.length) return { ...EMPTY };

  const draw = main.selections.find((s) => isDraw(s.name));
  const sides = main.selections.filter((s) => !isDraw(s.name));
  return {
    home: positive(sides[0]?.odds),
    draw: positive(draw?.odds),
    away: positive(sides[1]?.odds),
  };
}

export function normalizeEvent(raw: NeutralTopEvent | NeutralHotGame | null | undefined): EventInput | null {
  if (!raw) return null;
  const id = String(raw.id ?? "");
  if (!id || !raw.start_time) return null;
  // An invalid date would make the renderer throw.
  if (Number.isNaN(new Date(raw.start_time).getTime())) return null;

  const odds = pickOdds("markets" in raw ? raw.markets : undefined);
  return {
    id,
    sport: toBotSport(raw.sport),
    name: String(raw.name ?? ""),
    startTime: String(raw.start_time),
    league: raw.league,
    home: odds.home,
    draw: odds.draw,
    away: odds.away,
  };
}

export function normalizeEvents(rawList: Array<NeutralTopEvent | NeutralHotGame>): EventInput[] {
  const out: EventInput[] = [];
  for (const raw of rawList) {
    const event = normalizeEvent(raw);
    if (event) out.push(event);
  }
  return out;
}
