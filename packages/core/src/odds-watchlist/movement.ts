import type { OddsSelection } from "./extract";

// When a price move is worth telling the user about, ported from the loop in
// OddsWatchlistScheduler.execute (laneta-server). Same numbers, same Spanish wording.

/** Absolute change in the decimal price that triggers an alert (laneta-server's ODDS_CHANGE_THRESHOLD). */
export const ODDS_CHANGE_THRESHOLD = 0.15;

/** The part of a WatchlistItem the comparison needs. */
export interface WatchedSelection {
  eventId: string;
  eventName: string;
  selectionName: string;
  targetOdds: number | null;
}

export interface OddsMovement {
  eventId: string;
  selectionName: string;
  eventName: string;
  previousOdds: number;
  currentOdds: number;
  /** Current minus previous, 2 decimals. */
  change: number;
  /** Percent of the previous price, 1 decimal. */
  changePercent: number;
  targetOdds: number | null;
  /** The price crossed the user's target (either way) since the last snapshot. */
  targetHit: boolean;
}

/**
 * Compares one watched selection's price in two snapshots. Alerts when the price moved
 * by ODDS_CHANGE_THRESHOLD or more, or crossed the user's target odds (the target wins
 * when both apply, as in laneta-server). `reason` is the Spanish tail of the
 * notification text: "Las cuotas de <selection> en <event> <reason>".
 * Null: no alert (selection missing from a snapshot, unreadable or unchanged price, small move).
 */
export function detectMovement(
  item: WatchedSelection,
  previous: OddsSelection[],
  current: OddsSelection[],
): { movement: OddsMovement; reason: string } | null {
  const now = current.find((s) => s.name === item.selectionName);
  const before = previous.find((s) => s.name === item.selectionName);
  if (!now || !before) return null;

  const currentPrice = Number.parseFloat(now.dec_prc);
  const previousPrice = Number.parseFloat(before.dec_prc);
  if (!currentPrice || !previousPrice || !Number.isFinite(currentPrice) || !Number.isFinite(previousPrice) || currentPrice === previousPrice) return null;

  const change = currentPrice - previousPrice;
  const changePercent = ((change / previousPrice) * 100).toFixed(1);

  let notify = false;
  let reason = "";
  if (Math.abs(change) >= ODDS_CHANGE_THRESHOLD) {
    notify = true;
    reason =
      change > 0
        ? `subieron de ${previousPrice.toFixed(2)} a ${currentPrice.toFixed(2)} (+${changePercent}%)`
        : `bajaron de ${previousPrice.toFixed(2)} a ${currentPrice.toFixed(2)} (${changePercent}%)`;
  }

  let targetHit = false;
  const target = item.targetOdds;
  if (target) {
    const crossedDown = previousPrice > target && currentPrice <= target;
    const crossedUp = previousPrice < target && currentPrice >= target;
    if (crossedDown || crossedUp) {
      targetHit = true;
      notify = true;
      reason = `alcanzaron tu objetivo de ${target.toFixed(2)} (ahora ${currentPrice.toFixed(2)})`;
    }
  }
  if (!notify) return null;

  return {
    reason,
    movement: {
      eventId: item.eventId,
      selectionName: item.selectionName,
      eventName: item.eventName,
      previousOdds: previousPrice,
      currentOdds: currentPrice,
      change: Number.parseFloat(change.toFixed(2)),
      changePercent: Number.parseFloat(changePercent),
      targetOdds: item.targetOdds,
      targetHit,
    },
  };
}
