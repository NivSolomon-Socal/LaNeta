import { prisma, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { UNAVAILABLE_WORKER_PART } from "./service";

/** One accumulated hot game, as the top-events job stores it (snake_case, like laneta-server's cache). */
export interface HotGame {
  name?: string | null;
  league_name?: string | null;
  sport_code?: string | null;
  excitement_score?: number | null;
  event_start_time?: string | null;
  [key: string]: unknown;
}

/**
 * What the hot-games admin routes need from the top-events job. The job and its
 * cache come with `sports` and the worker (not merged yet); the worker
 * registers an implementation with `setHotGamesAdminGateway`.
 */
export interface HotGamesAdminGateway {
  /** False for the no-op default: there is no scheduler to read or start. */
  available: boolean;
  /** The accumulated hot games (all of them, unfiltered). */
  listAccumulated(): Promise<HotGame[]>;
  /** The scheduler's status object, passed through as is. */
  getSchedulerStatus(): Promise<unknown>;
  isRunning(): Promise<boolean>;
  /** Starts a run and returns without waiting for it to finish. */
  triggerNow(): Promise<void>;
}

export const noopHotGamesGateway: HotGamesAdminGateway = {
  available: false,
  listAccumulated: async () => [],
  getSchedulerStatus: async () => UNAVAILABLE_WORKER_PART,
  isRunning: async () => false,
  triggerNow: async () => {},
};

let gateway: HotGamesAdminGateway = noopHotGamesGateway;

export function getHotGamesAdminGateway(): HotGamesAdminGateway {
  return gateway;
}

/** Register the worker's implementation; call with no argument to go back to the no-op default. */
export function setHotGamesAdminGateway(next?: HotGamesAdminGateway): void {
  gateway = next ?? noopHotGamesGateway;
}

const time = (g: HotGame) => new Date(g.event_start_time ?? "").getTime();

/** Same shape as laneta-server's `getAccumulatedHotGamesMetadataFromData`. */
function metadataOf(games: HotGame[]) {
  if (games.length === 0) return { count: 0, earliestGame: null, latestGame: null };
  const sorted = [...games].sort((a, b) => time(a) - time(b));
  return { count: games.length, earliestGame: sorted[0]?.event_start_time, latestGame: sorted.at(-1)?.event_start_time };
}

/**
 * GET /hot-games: laneta-server's listing. `search` (name or league, case-insensitive)
 * and `sport` filter, best excitement score first, `page` / `limit` (1-100, default 20);
 * `sports` lists every sport code before filtering, `metadata` covers the filtered set.
 */
export async function listHotGames(params: URLSearchParams) {
  const g = getHotGamesAdminGateway();
  const [all, scheduler] = await Promise.all([g.listAccumulated(), g.getSchedulerStatus()]);
  let games = [...all];
  const search = params.get("search");
  if (search) {
    const q = search.toLowerCase();
    games = games.filter((x) => x.name?.toLowerCase().includes(q) || x.league_name?.toLowerCase().includes(q));
  }
  const sport = params.get("sport");
  if (sport) games = games.filter((x) => x.sport_code === sport);
  games.sort((a, b) => (b.excitement_score || 0) - (a.excitement_score || 0));

  const total = games.length;
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "", 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(params.get("limit") ?? "", 10) || 20));
  return {
    hotGames: games.slice((page - 1) * limit, page * limit),
    metadata: metadataOf(games),
    scheduler,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    sports: [...new Set(all.map((x) => x.sport_code).filter(Boolean))],
  };
}

export type TriggerHotGamesResult = "triggered" | "already_running" | "unavailable";

/** POST /hot-games/trigger: starts the scheduler without waiting; audited as hot_games.trigger only when it started. */
export async function triggerHotGames(actor: AdminActor, db: PrismaClient = prisma): Promise<TriggerHotGamesResult> {
  const g = getHotGamesAdminGateway();
  if (!g.available) return "unavailable";
  if (await g.isRunning()) return "already_running";
  g.triggerNow().catch((error) => console.error("[admin/hot-games] manual trigger failed:", error));
  await recordAdminAction(db, actor, { action: "hot_games.trigger" });
  return "triggered";
}
