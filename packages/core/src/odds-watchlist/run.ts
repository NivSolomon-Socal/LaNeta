import { prisma, type Prisma, type PrismaClient } from "@laneta/db";
import { sendOddsMovementEmail } from "../email/odds-movement-alert";
import { emitToUser, isUserOnline } from "../realtime";
import { defaultOddsEmailGate, type OddsEmailGate } from "./email-gate";
import { OddsEventNotFoundError } from "./errors";
import { extractSelections, marketTypeFor, type OddsSelection } from "./extract";
import { detectMovement, type OddsMovement } from "./movement";

// One run of the odds watchlist, ported from OddsWatchlistScheduler.execute in laneta-server
// services/scheduler/oddsWatchlistScheduler.js (every 30 minutes). apps/worker runs it on a
// schedule; the sports API call is injected so this stays testable without a network.
//
// Changes from laneta-server:
// - Only ACTIVE users are checked (laneta-server hard-deleted users; here they are soft-deleted).
// - Online is the Redis presence shared by every worker, not an in-memory map.
// - The cleanup runs even when nothing is watched (laneta-server skipped it then).
// - An event the API doesn't know any more (404) is counted apart, not as a failure, and a run
//   where every other event failed is reported (`allFailed`) instead of looking fine.
// - The offline email is actually sent (laneta-server's never was, see odds-movement-alert.ts),
//   at most once per user per `emailMinIntervalMs` (default 3 h), the moves of the runs in
//   between combined into the next email (email-gate.ts), and it can be turned off (`emailsEnabled`).

/** Watchlist items read per run (laneta-server's MAX_WATCHLIST_BATCH). */
export const MAX_WATCHLIST_ITEMS = 5000;
/** Events whose odds are fetched at the same time (laneta-server's pLimit(3)). */
export const ODDS_FETCH_CONCURRENCY = 3;
/** Snapshots older than this are deleted: 48 runs of 30 minutes. */
export const SNAPSHOT_KEEP_MS = 48 * 30 * 60 * 1000;
/** Watchlist items whose game started longer ago than this are deleted. */
export const EXPIRED_ITEM_AFTER_START_MS = 24 * 60 * 60 * 1000;

export interface OddsUser {
  id: string;
  clerkId: string;
  email: string;
  firstName: string | null;
}

export interface RunOddsWatchlistOptions {
  /** The sports API's odds answer for one event and market type. Throw OddsEventNotFoundError for a 404. */
  fetchOdds: (eventId: string, marketType: string) => Promise<unknown>;
  db?: PrismaClient;
  now?: Date;
  /** Default: the Redis presence (`isUserOnline` from realtime). */
  isOnline?: (clerkId: string) => Promise<boolean>;
  /** Live notification to the user's room. Default: `emitToUser(clerkId, "notification", …)`. */
  notify?: (clerkId: string, notification: Record<string, unknown> & { message: string }) => void;
  /** Email for an offline user. Default: sendOddsMovementEmail. */
  sendEmail?: (user: OddsUser, movements: OddsMovement[]) => Promise<unknown>;
  /** False: offline users get no email (online users still get the live event). Default true. */
  emailsEnabled?: boolean;
  /** One email per user at most this often. Default 3 hours. */
  emailMinIntervalMs?: number;
  /** Where the per-user limit is remembered. Default: Redis when REDIS_URL is set, else this process. */
  emailGate?: OddsEmailGate;
  concurrency?: number;
  maxItems?: number;
}

export interface OddsWatchlistStats {
  /** Watched selections read (items of ACTIVE users whose game hasn't started). */
  selectionsWatched: number;
  /** Events whose odds were requested. */
  eventsChecked: number;
  /** Events that failed for another reason than a 404. */
  eventsFailed: number;
  /** Events the sports API no longer knows. */
  eventsGone: number;
  firstError: string | null;
  /** Every event that could be checked failed: the sports API is probably down. */
  allFailed: boolean;
  /** Price moves told to users (a socket event each). */
  notificationsSent: number;
  /** Offline users an email was queued for, and those it couldn't be queued for. */
  usersEmailed: number;
  emailsFailed: number;
  /** Offline users not emailed because they were emailed less than the interval ago (their moves are kept for the next email). */
  emailsThrottled: number;
  /** Offline users not emailed because emails are off, or their kept moves cancelled out. */
  emailsSkipped: number;
  snapshotsDeleted: number;
  itemsExpired: number;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs `fn` over `items`, at most `limit` at a time. `fn` must not throw. */
async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** The selections of a stored snapshot (JSON), dropping anything malformed. */
function storedSelections(value: Prisma.JsonValue): OddsSelection[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return [];
    const { name, dec_prc } = entry as Record<string, unknown>;
    return typeof name === "string" && typeof dec_prc === "string" ? [{ name, dec_prc }] : [];
  });
}

export async function runOddsWatchlist(options: RunOddsWatchlistOptions): Promise<OddsWatchlistStats> {
  const db = options.db ?? prisma;
  const now = options.now ?? new Date();
  const isOnline = options.isOnline ?? isUserOnline;
  const notify = options.notify ?? ((clerkId, notification) => emitToUser(clerkId, "notification", notification));
  const sendEmail = options.sendEmail ?? ((user, movements) => sendOddsMovementEmail(user, movements, { db }));
  const maxItems = options.maxItems ?? MAX_WATCHLIST_ITEMS;

  const items = await db.watchlistItem.findMany({
    where: { startTime: { gt: now }, user: { status: "ACTIVE" } },
    include: { user: { select: { id: true, clerkId: true, email: true, firstName: true, preferences: { select: { oddsAlerts: true } } } } },
    take: maxItems,
    orderBy: { startTime: "asc" },
  });
  if (items.length === maxItems) console.warn(`[odds-watchlist] hit the watchlist cap (${maxItems}); some items are skipped`);

  const stats: OddsWatchlistStats = {
    selectionsWatched: items.length,
    eventsChecked: 0,
    eventsFailed: 0,
    eventsGone: 0,
    firstError: null,
    allFailed: false,
    notificationsSent: 0,
    usersEmailed: 0,
    emailsFailed: 0,
    emailsThrottled: 0,
    emailsSkipped: 0,
    snapshotsDeleted: 0,
    itemsExpired: 0,
  };

  const events = new Map<string, { sportCode: string; items: typeof items }>();
  for (const item of items) {
    const entry = events.get(item.eventId) ?? { sportCode: item.sportCode, items: [] };
    entry.items.push(item);
    events.set(item.eventId, entry);
  }
  stats.eventsChecked = events.size;
  if (events.size > 0) console.info(`[odds-watchlist] checking ${events.size} events for ${items.length} watched selections`);

  // Moves of offline users, collected for one email each.
  const toEmail = new Map<string, { user: OddsUser; movements: OddsMovement[] }>();

  await mapLimit([...events], options.concurrency ?? ODDS_FETCH_CONCURRENCY, async ([eventId, { sportCode, items: watched }]) => {
    try {
      const marketType = marketTypeFor(sportCode);
      const current = extractSelections(await options.fetchOdds(eventId, marketType), marketType);
      if (current.length === 0) return;

      await db.oddsSnapshot.create({ data: { eventId, marketType, selections: current } });
      // The latest one before the snapshot just written.
      const previousSnapshot = await db.oddsSnapshot.findFirst({ where: { eventId }, orderBy: { capturedAt: "desc" }, skip: 1 });
      if (!previousSnapshot) return; // first snapshot of this event: nothing to compare
      const previous = storedSelections(previousSnapshot.selections);

      for (const item of watched) {
        if (item.user.preferences?.oddsAlerts === false) continue;
        const found = detectMovement(item, previous, current);
        if (!found) continue;
        const { movement, reason } = found;

        const online = await isOnline(item.user.clerkId);
        notify(item.user.clerkId, {
          type: "odds_movement",
          title: `Cuotas en movimiento: ${item.selectionName}`,
          message: `Las cuotas de ${item.selectionName} en ${item.eventName} ${reason}`,
          data: movement,
        });
        stats.notificationsSent++;
        if (!online) {
          const entry = toEmail.get(item.user.clerkId) ?? { user: { id: item.user.id, clerkId: item.user.clerkId, email: item.user.email, firstName: item.user.firstName }, movements: [] };
          entry.movements.push(movement);
          toEmail.set(item.user.clerkId, entry);
        }
        console.info(`[odds-watchlist] notified ${item.user.clerkId}: ${item.selectionName} ${reason} (online: ${online})`);
      }
    } catch (error) {
      if (error instanceof OddsEventNotFoundError) {
        stats.eventsGone++;
        return;
      }
      stats.eventsFailed++;
      stats.firstError ??= errorText(error);
      console.error(`[odds-watchlist] event ${eventId} failed: ${errorText(error)}`);
    }
  });

  // One email per offline user, listing all of their moves (and those kept since their last email),
  // at most once per interval. A failed one doesn't stop the others.
  const emailsEnabled = options.emailsEnabled ?? true;
  const gate = emailsEnabled ? (options.emailGate ?? defaultOddsEmailGate(options.emailMinIntervalMs)) : null;
  await Promise.all(
    [...toEmail.values()].map(async ({ user, movements }) => {
      if (!gate) {
        stats.emailsSkipped++;
        return;
      }
      let toSend: OddsMovement[] | null;
      try {
        toSend = await gate.admit(user.id, movements);
      } catch (error) {
        stats.emailsFailed++;
        console.error(`[odds-watchlist] could not check the email limit for ${user.email}: ${errorText(error)}`);
        return;
      }
      if (toSend === null) {
        stats.emailsThrottled++;
        return;
      }
      if (toSend.length === 0) {
        stats.emailsSkipped++;
        return;
      }
      try {
        await sendEmail(user, toSend);
        stats.usersEmailed++;
      } catch (error) {
        stats.emailsFailed++;
        console.error(`[odds-watchlist] could not queue the email for ${user.email}: ${errorText(error)}`);
        // Not emailed: don't count this as their email for the interval, and keep the moves.
        await gate.release(user.id, toSend).catch(() => {});
      }
    }),
  );

  stats.snapshotsDeleted = (await db.oddsSnapshot.deleteMany({ where: { capturedAt: { lt: new Date(now.getTime() - SNAPSHOT_KEEP_MS) } } })).count;
  stats.itemsExpired = (await db.watchlistItem.deleteMany({ where: { startTime: { lt: new Date(now.getTime() - EXPIRED_ITEM_AFTER_START_MS) } } })).count;
  if (stats.itemsExpired > 0) console.info(`[odds-watchlist] cleaned up ${stats.itemsExpired} expired watchlist items`);

  stats.allFailed = stats.eventsFailed > 0 && stats.eventsFailed + stats.eventsGone === stats.eventsChecked;
  console.info(
    `[odds-watchlist] done: ${stats.eventsChecked} events, ${stats.notificationsSent} notifications, ${stats.usersEmailed} emails` +
      (stats.emailsThrottled > 0 ? ` (${stats.emailsThrottled} held back by the limit)` : "") +
      (stats.eventsFailed > 0 ? `, ${stats.eventsFailed} events failed` : ""),
  );
  return stats;
}
