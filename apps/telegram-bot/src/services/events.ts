import { getSports } from "../lib/sports";
import { logger } from "../logger";
import type { Odds } from "../lib/competitor-odds";
import { normalizeEvents, pickOdds } from "./normalizeEvent";
import type { EventInput } from "./render";

/** How far ahead the sport lists and the hot list look. */
export const SPORT_DAYS = 5;
export const HOT_DAYS = 7;

/** Upcoming events of one bot sport, soonest first, without duplicates. */
export async function getSportEvents(botSport: string, days = SPORT_DAYS): Promise<EventInput[]> {
  const body = await getSports().topEvents({ days, odds: false, ai: false });
  const seen = new Set<string>();
  const events: EventInput[] = [];
  for (const event of normalizeEvents(body.events ?? [])) {
    if (event.sport !== botSport || seen.has(event.id)) continue;
    seen.add(event.id);
    events.push(event);
  }
  return events.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
}

/**
 * The hot games (already ranked by the API), with their odds. The AI ranking can
 * be slow on a cold cache: when it fails or times out, ask once more without it,
 * and answer an empty list (not an error) if that fails too.
 */
export async function getHotEvents(): Promise<EventInput[]> {
  const sports = getSports();
  try {
    return normalizeEvents((await sports.topEvents({ days: HOT_DAYS, odds: true, ai: true })).hotGames ?? []);
  } catch (e) {
    logger.warn(`[hot] ranked top events failed, retrying without AI: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    return normalizeEvents((await sports.topEvents({ days: HOT_DAYS, odds: true, ai: false })).hotGames ?? []);
  } catch (e) {
    logger.error(`[hot] top events unavailable: ${e instanceof Error ? e.message : String(e)}`);
    return [];
  }
}

/** One event's home / draw / away odds. Nulls when the API is unreachable or the event has no main market. */
export async function fetchEventOdds(eventId: string): Promise<Odds> {
  try {
    const body = await getSports().eventMarkets(eventId);
    return pickOdds(body.data?.event?.markets);
  } catch {
    return { home: null, draw: null, away: null };
  }
}

/** One event by (scope, eventId). `scope` is "hot" or a bot sport code. Null when not found. */
export async function resolveEvent(scope: string, eventId: string): Promise<EventInput | null> {
  const events = scope === "hot" ? await getHotEvents() : await getSportEvents(scope);
  return events.find((e) => e.id === eventId) ?? null;
}
