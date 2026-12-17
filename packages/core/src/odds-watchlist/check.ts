import { prisma, type PrismaClient } from "@laneta/db";
import type { OddsMovement, OddsMovementRecipient } from "../email/odds-movement";
import { extractSelections, type OddsSelection } from "./extract";

// The odds-movement check, from laneta-server services/scheduler/oddsWatchlistScheduler.js
// (execute). The cron job, the socket and the email queue live in apps/worker, so they
// are passed in; see MIGRATION.md.

/**
 * Notify when a price moves by at least this much, in decimal odds (not a percentage).
 * Prices have two decimals, so the comparison allows for floating-point error: in
 * laneta-server a move from 2.00 to 2.15 (2.15 - 2 is 0.14999999999999991) did not count.
 */
export const ODDS_CHANGE_THRESHOLD = 0.15;
const FLOAT_TOLERANCE = 1e-9;
/** Watched items read per run; more are skipped (warned about), oldest games first. */
export const MAX_WATCHLIST_BATCH = 5000;
/** Events fetched at the same time. */
export const ODDS_FETCH_CONCURRENCY = 3;
/** Snapshots older than this are deleted: 48 snapshots at 30 minute intervals. */
export const SNAPSHOT_KEEP_MS = 48 * 30 * 60 * 1000;
/** A watched item is deleted once its game started this long ago. */
export const WATCHLIST_KEEP_AFTER_START_MS = 24 * 60 * 60 * 1000;

/** Market type to ask for, by sport code (laneta-server MKT_SORT_MAP); MRES when the sport isn't listed. */
export const MARKET_TYPE_BY_SPORT: Record<string, string> = {
  FOOT: "MRES",
  BASK: "H2HT",
  BASE: "HHTT",
  TENN: "HTOH",
  AMFO: "H2HT",
  POLI: "MRES",
  ESPS: "MRES",
  BOXI: "MREP",
};
export const DEFAULT_MARKET_TYPE = "MRES";

export interface OddsNotification {
  type: "odds_movement";
  title: string;
  message: string;
  data: OddsMovement;
}

export interface OddsWatchlistDeps {
  db?: PrismaClient;
  /** One event's odds for a market type: the sports API's `eventOdds` (raw feed body). */
  fetchOdds: (eventId: string, marketType: string) => Promise<unknown>;
  /**
   * Sends the in-app notification (socket event to the user) and says whether they
   * were online. Users it answers `false` for get the email instead.
   */
  notify: (clerkId: string, notification: OddsNotification) => Promise<{ websocket: boolean }>;
  /** Sends one user their movements by email: `sendOddsMovementEmail` with the email queue. */
  sendEmail: (user: OddsMovementRecipient, movements: OddsMovement[]) => Promise<unknown>;
  now?: () => Date;
  log?: Pick<Console, "info" | "warn" | "error">;
}

export interface OddsWatchlistStats {
  eventsChecked: number;
  selectionsWatched: number;
  notificationsSent: number;
  /** Users emailed (the offline ones with at least one movement). */
  emailsSent: number;
  durationMs: number;
}

/**
 * Whether the user gets odds alerts at all (the socket notification): `oddsAlerts` only.
 * A missing preferences row or value counts as on (the column defaults).
 */
export const oddsAlertsEnabled = (preferences: { oddsAlerts?: boolean | null } | null | undefined): boolean =>
  preferences?.oddsAlerts !== false;

/**
 * Whether an offline user is also emailed their odds movements: `oddsAlerts` and `alerts` (the
 * email-alerts flag). Unsubscribe (also the one-click header on the odds email) and the
 * email-suppression jobs turn `alerts` off, so they stop odds emails but not the socket notification.
 * A missing preferences row or value counts as on (the column defaults).
 */
export const oddsEmailsEnabled = (preferences: { alerts?: boolean | null; oddsAlerts?: boolean | null } | null | undefined): boolean =>
  oddsAlertsEnabled(preferences) && preferences?.alerts !== false;

const price = (selection: OddsSelection | undefined) => Number.parseFloat(selection?.dec_prc ?? "");

/** Spanish wording of laneta-server's notification, e.g. "subieron de 1.80 a 2.10 (+16.7%)". */
function describeMove(previous: number, current: number, changePercent: string, targetOdds: number | null, targetHit: boolean, thresholdHit: boolean): string {
  if (targetHit && targetOdds) return `alcanzaron tu objetivo de ${targetOdds.toFixed(2)} (ahora ${current.toFixed(2)})`;
  if (!thresholdHit) return "";
  return current > previous
    ? `subieron de ${previous.toFixed(2)} a ${current.toFixed(2)} (+${changePercent}%)`
    : `bajaron de ${previous.toFixed(2)} a ${current.toFixed(2)} (${changePercent}%)`;
}

/** Runs `tasks` with at most `limit` at a time (laneta-server used p-limit). */
async function inParallel<T>(tasks: (() => Promise<T>)[], limit: number): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]!();
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

/**
 * One check of every watched selection:
 * 1. reads watched items whose game hasn't started (5000 at most, soonest first);
 * 2. per event (3 at a time): asks for its odds, stores a snapshot, compares with the previous one;
 * 3. per watched selection (skipping users with `oddsAlerts` off): notifies when the price moved by
 *    0.15 or more, or crossed the user's target price (the target message wins);
 * 4. emails, once per user, the movements of users who were offline and have `alerts` (email) on;
 * 5. deletes snapshots older than 24 h and watched items whose game started over 24 h ago.
 *
 * A failing event (odds fetch, snapshot) is logged and skipped; the rest are still checked.
 * Unlike laneta-server, an error outside the per-event work (e.g. the database being
 * down) is thrown, so the cron runner records the run as failed instead of it being logged and lost.
 */
export async function checkOddsWatchlist(deps: OddsWatchlistDeps): Promise<OddsWatchlistStats> {
  const db = deps.db ?? prisma;
  const log = deps.log ?? console;
  const now = (deps.now ?? (() => new Date()))();
  const started = Date.now();
  const stats: OddsWatchlistStats = { eventsChecked: 0, selectionsWatched: 0, notificationsSent: 0, emailsSent: 0, durationMs: 0 };

  const items = await db.watchlistItem.findMany({
    where: { startTime: { gt: now }, user: { status: "ACTIVE" } },
    include: { user: { select: { id: true, clerkId: true, email: true, firstName: true, preferences: true } } },
    take: MAX_WATCHLIST_BATCH,
    orderBy: { startTime: "asc" },
  });
  if (items.length === MAX_WATCHLIST_BATCH) log.warn(`[odds-watchlist] hit the batch cap (${MAX_WATCHLIST_BATCH}); some items are skipped`);

  if (items.length > 0) {
    const byEvent = new Map<string, { sportCode: string; items: typeof items }>();
    for (const item of items) {
      const entry = byEvent.get(item.eventId) ?? { sportCode: item.sportCode, items: [] };
      entry.items.push(item);
      byEvent.set(item.eventId, entry);
    }
    stats.eventsChecked = byEvent.size;
    stats.selectionsWatched = items.length;
    log.info(`[odds-watchlist] checking ${byEvent.size} events for ${items.length} watched selections`);

    // Per user (by clerk id): who they are and what moved, for one email each.
    const offline = new Map<string, { user: OddsMovementRecipient; movements: OddsMovement[] }>();

    await inParallel(
      [...byEvent].map(([eventId, { sportCode, items: watched }]) => async () => {
        try {
          const marketType = MARKET_TYPE_BY_SPORT[sportCode] ?? DEFAULT_MARKET_TYPE;
          const current = extractSelections(await deps.fetchOdds(eventId, marketType), marketType);
          if (current.length === 0) return;

          await db.oddsSnapshot.create({ data: { eventId, marketType, selections: current as unknown as object[] } });
          // The newest one is the snapshot just stored; the one before it is what to compare with.
          const previousSnapshot = await db.oddsSnapshot.findFirst({ where: { eventId }, orderBy: { capturedAt: "desc" }, skip: 1 });
          if (!previousSnapshot) return; // first snapshot: nothing to compare yet
          const previous = previousSnapshot.selections as unknown as OddsSelection[];

          for (const item of watched) {
            if (!oddsAlertsEnabled(item.user.preferences)) continue;
            const currentPrice = price(current.find((s) => s.name === item.selectionName));
            const previousPrice = price(previous.find((s) => s.name === item.selectionName));
            if (!currentPrice || !previousPrice || currentPrice === previousPrice) continue;

            const change = currentPrice - previousPrice;
            const changePercent = ((change / previousPrice) * 100).toFixed(1);
            const thresholdHit = Math.abs(change) >= ODDS_CHANGE_THRESHOLD - FLOAT_TOLERANCE;
            const target = item.targetOdds;
            const targetHit = Boolean(target) && ((previousPrice > target! && currentPrice <= target!) || (previousPrice < target! && currentPrice >= target!));
            if (!thresholdHit && !targetHit) continue;

            const movement: OddsMovement = {
              eventId: item.eventId,
              selectionName: item.selectionName,
              eventName: item.eventName,
              previousOdds: previousPrice,
              currentOdds: currentPrice,
              change: Number.parseFloat(change.toFixed(2)),
              changePercent: Number.parseFloat(changePercent),
              targetOdds: target,
              targetHit,
            };
            const reason = describeMove(previousPrice, currentPrice, changePercent, target, targetHit, thresholdHit);
            const { websocket } = await deps.notify(item.user.clerkId, {
              type: "odds_movement",
              title: `Cuotas en movimiento: ${item.selectionName}`,
              message: `Las cuotas de ${item.selectionName} en ${item.eventName} ${reason}`,
              data: movement,
            });
            if (!websocket && oddsEmailsEnabled(item.user.preferences)) {
              const entry = offline.get(item.user.clerkId) ?? { user: { id: item.user.id, email: item.user.email }, movements: [] };
              entry.movements.push(movement);
              offline.set(item.user.clerkId, entry);
            }
            stats.notificationsSent += 1;
            log.info(`[odds-watchlist] notified ${item.user.clerkId}: ${item.selectionName} ${reason} (online: ${websocket})`);
          }
        } catch (error) {
          log.error(`[odds-watchlist] failed to check event ${eventId}:`, error instanceof Error ? error.message : error);
        }
      }),
      ODDS_FETCH_CONCURRENCY,
    );

    if (offline.size > 0) log.info(`[odds-watchlist] emailing ${offline.size} offline users`);
    await Promise.all(
      [...offline.values()].map(async ({ user, movements }) => {
        try {
          await deps.sendEmail(user, movements);
          stats.emailsSent += 1;
        } catch (error) {
          log.error(`[odds-watchlist] failed to email user ${user.id}:`, error instanceof Error ? error.message : error);
        }
      }),
    );
  } else {
    log.info("[odds-watchlist] no active watchlist items");
  }

  // Old snapshots and finished games are cleaned up on every run, even an empty one.
  await db.oddsSnapshot.deleteMany({ where: { capturedAt: { lt: new Date(now.getTime() - SNAPSHOT_KEEP_MS) } } });
  const { count } = await db.watchlistItem.deleteMany({ where: { startTime: { lt: new Date(now.getTime() - WATCHLIST_KEEP_AFTER_START_MS) } } });
  if (count > 0) log.info(`[odds-watchlist] removed ${count} expired watchlist items`);

  stats.durationMs = Date.now() - started;
  return stats;
}
