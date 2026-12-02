// Response shaping for the sports routes. xml2js turns a single child into an
// object and several into an array, so every level may be either.

type Node = Record<string, unknown>;

function asArray(value: unknown): Node[] {
  if (value == null) return [];
  return (Array.isArray(value) ? value : [value]) as Node[];
}

function startTime(ev: Node): number {
  const time = Date.parse(String(ev.start_time ?? ""));
  return Number.isNaN(time) ? 0 : time;
}

function sortList(parent: Node, key: string): void {
  const list = parent[key];
  if (Array.isArray(list)) (list as Node[]).sort((a, b) => startTime(a) - startTime(b));
}

/**
 * Sorts events by start time, soonest first (events without one go first),
 * in both `Sport.Event` and `Sport.SBClass[].SBType[].Ev`. Mutates `sport`.
 * laneta-server skipped the nested events when there was only one SBClass or
 * SBType (an object, not an array), so e.g. a Mexico-only list stayed unsorted.
 */
export function sortEventsByStartTime(sport: unknown): void {
  for (const s of asArray(sport)) {
    sortList(s, "Event");
    for (const sbClass of asArray(s.SBClass)) {
      for (const sbType of asArray(sbClass.SBType)) sortList(sbType, "Ev");
    }
  }
}

/**
 * Keeps only the markets whose name contains `search` (case-insensitive).
 * Searches shorter than 2 characters are ignored, as before. As in
 * laneta-server's output, one match stays a single object and an event with
 * no matches loses its `Mkt` key. Mutates `sport`.
 */
export function filterMarketsByName(sport: unknown, search: string): void {
  const term = search.toLowerCase().trim();
  if (term.length < 2) return;

  for (const s of asArray(sport)) {
    for (const sbClass of asArray(s.SBClass)) {
      for (const sbType of asArray(sbClass.SBType)) {
        for (const ev of asArray(sbType.Ev)) {
          if (ev.Mkt == null) continue;
          const kept = asArray(ev.Mkt).filter((mkt) => String(mkt.name ?? "").toLowerCase().includes(term));
          if (kept.length === 0) delete ev.Mkt;
          else ev.Mkt = kept.length === 1 ? kept[0] : kept;
        }
      }
    }
  }
}
