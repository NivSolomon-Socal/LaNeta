import { sendHotGameAlertBurst, type HotGameAlertDeps, type HotGameAlertResult } from "../email/hot-game-alert";
import { selectNewHotGames, type HotGame } from "./select";
import type { AlertedGamesStore } from "./store";

export interface HotGameAlertRunOptions {
  /** The `hotGames` list from GET /api/top-events. */
  games: HotGame[];
  store: AlertedGamesStore;
  now?: Date;
  /** Default: sendHotGameAlertBurst (email to every subscribed user). */
  send?: (games: HotGame[]) => Promise<HotGameAlertResult>;
  /** Passed to the default send: users who get no email and why (analytics). */
  onSkipped?: HotGameAlertDeps["onSkipped"];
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
 * picks the listed games not alerted yet (3-7 days out, top 10 by score), emails
 * them, then records them. They are recorded only after the send went through, so a
 * failed send (Redis down, DB error) doesn't lose the alert: the next run picks the
 * same games again. Cost: if the send failed part way (some batches already queued),
 * those users get the email again then. (laneta-server recorded first, so a failed
 * send was lost.)
 *
 * Nothing recorded yet (first run ever):
 * - the run at worker start only records every listed game and emails nothing, so a
 *   deploy never emails the service's whole accumulated list;
 * - a scheduled or manual run alerts like any other (at most 10 games, 3-7 days out),
 *   so a failed startup run doesn't cost the first alert.
 */
export async function runHotGameAlerts(options: HotGameAlertRunOptions): Promise<HotGameAlertStats> {
  const { games, store } = options;
  const now = options.now ?? new Date();
  const send = options.send ?? ((picked: HotGame[]) => sendHotGameAlertBurst(picked, { now, onSkipped: options.onSkipped }));
  const stats: HotGameAlertStats = { listed: games.length, mode: "alerted", alerted: 0, alertedIds: [], recipients: 0, batches: 0 };

  const seeded = await store.isSeeded();
  if (options.startup) {
    if (seeded) return { ...stats, mode: "skipped" };
    await store.add(games.filter((game) => game.id), now);
    await store.markSeeded();
    console.info(`[hot-games] first run: recorded ${games.length} listed games without alerting`);
    return { ...stats, mode: "seeded" };
  }

  const picked = selectNewHotGames(games, await store.alertedIds(), { now });
  if (picked.length === 0) {
    await store.add([], now);
    if (!seeded) await store.markSeeded();
    console.info(`[hot-games] no new hot games (${games.length} listed)`);
    return stats;
  }

  const result = await send(picked);
  await store.add(picked, now);
  if (!seeded) await store.markSeeded();
  console.info(`[hot-games] alerted ${picked.length} new games: ${picked.map((game) => game.name).join(", ")}`);
  return { ...stats, alerted: picked.length, alertedIds: picked.map((game) => game.id), recipients: result.recipients, batches: result.batches };
}
