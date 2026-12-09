import { sendHotGameAlertBurst, type HotGameAlertResult } from "../email/hot-game-alert";
import { selectNewHotGames, type HotGame } from "./select";
import type { AlertedGamesStore } from "./store";

export interface HotGameAlertRunOptions {
  /** The `hotGames` list from GET /api/top-events. */
  games: HotGame[];
  store: AlertedGamesStore;
  now?: Date;
  /** Default: sendHotGameAlertBurst (email to every subscribed user). */
  send?: (games: HotGame[]) => Promise<HotGameAlertResult>;
  /**
   * The run at worker start: only records the listed games if nothing was recorded
   * yet, never alerts (laneta-server's startup run only filled an empty list).
   */
  startup?: boolean;
}

export interface HotGameAlertStats {
  /** Hot games the service listed. */
  listed: number;
  /** "seeded": first run, games recorded without alerting; "skipped": startup run, already seeded. */
  mode: "seeded" | "skipped" | "alerted";
  /** Games alerted in this run. */
  alerted: number;
  alertedIds: string[];
  recipients: number;
  batches: number;
}

/**
 * One hot-game alert run (the alert half of laneta-server's topEventsScheduler):
 * picks the listed games not alerted yet (3-7 days out, top 10 by score), records
 * them, then emails them. They are recorded before sending, as laneta-server added
 * games to its list before alerting, so a failed send is not repeated next run.
 *
 * The first run ever only records what is already listed: otherwise it would email
 * every game the service had accumulated.
 */
export async function runHotGameAlerts(options: HotGameAlertRunOptions): Promise<HotGameAlertStats> {
  const { games, store } = options;
  const now = options.now ?? new Date();
  const send = options.send ?? ((picked: HotGame[]) => sendHotGameAlertBurst(picked, { now }));
  const stats: HotGameAlertStats = { listed: games.length, mode: "alerted", alerted: 0, alertedIds: [], recipients: 0, batches: 0 };

  if (!(await store.isSeeded())) {
    await store.add(games.filter((game) => game.id), now);
    await store.markSeeded();
    console.info(`[hot-games] first run: recorded ${games.length} listed games without alerting`);
    return { ...stats, mode: "seeded" };
  }
  if (options.startup) return { ...stats, mode: "skipped" };

  const picked = selectNewHotGames(games, await store.alertedIds(), { now });
  await store.add(picked, now);
  if (picked.length === 0) {
    console.info(`[hot-games] no new hot games (${games.length} listed)`);
    return stats;
  }

  const result = await send(picked);
  console.info(`[hot-games] alerted ${picked.length} new games: ${picked.map((game) => game.name).join(", ")}`);
  return { ...stats, alerted: picked.length, alertedIds: picked.map((game) => game.id), recipients: result.recipients, batches: result.batches };
}
