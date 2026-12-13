/**
 * Sorts a raw-feed `Sport` object's events by `start_time`, soonest first, in
 * place. Ported from laneta-server utils/sortEvents.js, which ran on every
 * GET /api/sports/:sportCode and /:sportCode/:sbTypeId response. Handles both
 * shapes the feed uses: `Sport.Event[]` and `Sport.SBClass[].SBType[].Ev[]`.
 * Like the original, only real arrays are sorted (a single event, which the
 * XML feed sends as an object, is left alone), and an event without
 * `start_time` counts as 1970-01-01.
 */
type FeedEvent = { start_time?: string };

const byStartTime = (a: FeedEvent, b: FeedEvent) =>
  new Date(a.start_time || 0).getTime() - new Date(b.start_time || 0).getTime();

export function sortEventsByStartTime(sport: unknown): void {
  if (!sport || typeof sport !== "object") return;
  const { Event, SBClass } = sport as { Event?: unknown; SBClass?: unknown };

  if (Array.isArray(Event)) (Event as FeedEvent[]).sort(byStartTime);

  if (Array.isArray(SBClass)) {
    for (const sbClass of SBClass as { SBType?: unknown }[]) {
      if (!Array.isArray(sbClass?.SBType)) continue;
      for (const sbType of sbClass.SBType as { Ev?: unknown }[]) {
        if (Array.isArray(sbType?.Ev)) (sbType.Ev as FeedEvent[]).sort(byStartTime);
      }
    }
  }
}
