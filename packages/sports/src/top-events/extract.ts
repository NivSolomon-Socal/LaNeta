import type { Raw } from "../odds-feed/client";
import { isWithinNextDays } from "./dates";
import { leaguePriority, type PriorityLeague } from "./leagues";

/** An upcoming event of a priority league (laneta-server extractUpcomingEvents.js). */
export interface UpcomingEvent {
  sport_code: string;
  name: string;
  start_time: string;
  event_id: string;
  sb_type_id: string | undefined;
  priority: number;
  league_name: string | undefined;
  is_womens: boolean;
}

const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

const WOMENS_KEYWORDS = [
  "women", "womens", "woman", "w/", "female", "females", "ladies", "girls", "feminine", "feminin", "w.", "(w)", "[w]",
  "w-league", "wleague", "wnba", "nwsl", "wsl", "wwc",
  "femenina", "femenil", "femenino", "mujeres", "mujer", "damas", "femeninas", "liga femenina",
  "feminino", "feminina", "femininas", "mulheres", "mulher",
  "femminile", "femminili", "donne", "donna",
  "femmes", "femme", "féminine", "féminines",
  "frauen", "damen",
  "u21 women", "u23 women", "u19 women", "u17 women", "women u21", "women u23", "women u19", "women u17",
  "womans", "womens'", "women's", "ladies'", "girls'", "female team", "female football", "female soccer",
];

/** True when the event or league name looks like a women's competition. */
export function isWomensEvent(eventName: string | undefined, leagueName = ""): boolean {
  const text = `${eventName} ${leagueName}`.toLowerCase();
  return WOMENS_KEYWORDS.some((keyword) => text.includes(keyword));
}

/**
 * Events of a league's feed answer that start within the next `days` days, with
 * their priority, soonest priority first. Reads both shapes the feed uses:
 * `Sport.SBClass[].SBType[].Ev[]` and a flat `Sport.Event[]`.
 */
export function extractUpcomingEvents(
  data: Raw,
  sportCode: string,
  days: number,
  leagues: readonly PriorityLeague[],
  now: Date = new Date(),
): UpcomingEvent[] {
  const events: UpcomingEvent[] = [];
  const sport = data?.Sport;
  if (!sport) return events;

  for (const sbClass of arr<Raw>(sport.SBClass)) {
    for (const sbType of arr<Raw>(sbClass.SBType)) {
      for (const ev of arr<Raw>(sbType.Ev)) {
        if (!isWithinNextDays(ev.start_time, days, now)) continue;
        const sbTypeId: string | undefined = sbType.sb_type_id || sbType.id;
        const name: string = ev.des || ev.name;
        const league: string | undefined = sbType.name || sbType.des;
        events.push({
          sport_code: sportCode,
          name,
          start_time: ev.start_time,
          event_id: ev.ev_id,
          sb_type_id: sbTypeId,
          priority: leaguePriority(leagues, sportCode, sbTypeId),
          league_name: league,
          is_womens: isWomensEvent(name, league),
        });
      }
    }
  }

  for (const ev of arr<Raw>(sport.Event)) {
    if (!isWithinNextDays(ev.start_time, days, now)) continue;
    const sbTypeId: string | undefined = ev.sb_type_id || ev.type_id;
    const name: string = ev.des || ev.name;
    events.push({
      sport_code: sportCode,
      name,
      start_time: ev.start_time,
      event_id: ev.ev_id,
      sb_type_id: sbTypeId,
      priority: leaguePriority(leagues, sportCode, sbTypeId),
      league_name: ev.league_name || ev.league || ev.type_name || undefined,
      is_womens: isWomensEvent(name),
    });
  }

  return events.sort((a, b) => a.priority - b.priority);
}
