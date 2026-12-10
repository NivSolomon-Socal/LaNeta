import { SportsError } from "../errors";
import type { SportsBody, SportsProvider } from "../provider";
import { createTopEventsPipeline, type TopEventsPipelineOptions } from "../top-events/pipeline";
import { createTopEventsRunner, type TopEventsRunner } from "../top-events/runner";
import type { OddsFeedClient, Raw } from "./client";
import { allMarketsForEvent, createOddsFeed } from "./feed";
import type { NeutralEventMarkets } from "../neutral";
import { leagueKey, relabel, sportName, toNeutralEvent, toNeutralHotGame, teamsOf, toNeutralMarkets } from "./neutral";
import type { UpcomingEvent } from "../top-events/extract";
import type { HotGame } from "../top-events/hot-game";

/**
 * A SportsProvider that reads the odds feed itself (laneta-server's own path),
 * for deployments that don't use the La Neta sports service. Raw feed routes come
 * from `createOddsFeed`; top events and event markets are built here and answered
 * in the neutral format the sports service uses (see ../neutral and ./neutral),
 * so a vendor can move between the two without any consumer noticing.
 */

const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

export interface OddsFeedProviderOptions extends Omit<TopEventsPipelineOptions, "feed"> {
  client: OddsFeedClient;
  /** The vendor id, echoed in `vendor` like the sports service does. */
  vendor?: string;
  /** The scheduler's runner, for `populate`; one is built over the pipeline when omitted. */
  runner?: TopEventsRunner;
}

export function createOddsFeedProvider(options: OddsFeedProviderOptions): SportsProvider & { pipeline: ReturnType<typeof createTopEventsPipeline>; runner: TopEventsRunner } {
  const { client } = options;
  const pipeline = createTopEventsPipeline({ ...options, feed: client });
  const runner = options.runner ?? createTopEventsRunner({ pipeline });

  return {
    pipeline,
    runner,
    feed: createOddsFeed(client),

    async topEvents({ days, odds, ai } = {}): Promise<SportsBody> {
      const body = await pipeline.buildTopEventsResponse({
        days: Math.min(7, Math.max(1, Number.parseInt(days ?? "", 10) || 7)),
        odds: odds !== "false",
        ai: ai !== "false",
      });
      const raw = body as {
        total?: number;
        leaguesSearched?: string;
        leaguesFailed?: string[];
        days?: number;
        events?: UpcomingEvent[];
        byLeague?: Record<string, UpcomingEvent[]>;
        hotGames: HotGame[];
        hotGamesCount: number;
        _accumulation: unknown;
        cache: unknown;
        fallbackUsed: boolean;
      };
      return {
        success: true,
        ...(options.vendor && { vendor: options.vendor }),
        total: raw.total ?? 0,
        leaguesSearched: relabel(raw.leaguesSearched ?? ""),
        days: raw.days ?? 0,
        leaguesFailed: raw.leaguesFailed?.length ?? 0,
        events: (raw.events ?? []).map(toNeutralEvent),
        byLeague: Object.fromEntries(Object.entries(raw.byLeague ?? {}).map(([label, events]) => [relabel(label), events.map(toNeutralEvent)])),
        hotGames: raw.hotGames.map(toNeutralHotGame),
        hotGamesCount: raw.hotGamesCount,
        _accumulation: raw._accumulation,
        cache: raw.cache,
        fallbackUsed: raw.fallbackUsed,
      } as unknown as SportsBody;
    },

    /** One event with all its markets: `{ data: { event: { id, name, start_time, sport, league, ..., teams[], markets[] } } }`. */
    async eventMarkets(eventId): Promise<SportsBody> {
      const data: Raw = await allMarketsForEvent(client, eventId);
      for (const sbClass of arr<Raw>(data.Sport?.SBClass)) {
        for (const sbType of arr<Raw>(sbClass.SBType)) {
          const ev = arr<Raw>(sbType.Ev)[0];
          if (!ev) continue;
          const name: string = ev.des || ev.name || "";
          const league: string = sbType.name || sbType.des || "";
          const event: NeutralEventMarkets = {
            id: String(ev.ev_id ?? eventId),
            name,
            start_time: ev.start_time,
            sport: sportName(data.Sport.sport_code),
            league,
            league_key: leagueKey(league),
            region: null, // not in the feed's event answer
            is_live: ev.is_live === "Y" || ev.is_live === true || ev.started === "Y", // the feed's in-play flag, when it sends one
            teams: teamsOf(name),
            markets: toNeutralMarkets(arr<Raw>(ev.Mkt), data.Sport.sport_code),
          };
          return { success: true, data: { event } } as unknown as SportsBody;
        }
      }
      throw new SportsError(404, "Event not found");
    },

    /** Runs the accumulation now and answers with its result (laneta-server `POST /api/top-events/populate`). */
    async populate(): Promise<SportsBody> {
      const outcome = await runner.run();
      if (outcome === "already_running") throw new SportsError(409, "Accumulation is already running");
      const status = runner.status();
      if (outcome === "failed") throw new SportsError(502, "Accumulation failed", { upstreamMessage: status.lastExecution?.error });
      const accumulated = await pipeline.getAccumulatedHotGames(false);
      return {
        success: true,
        message: "Accumulation run completed",
        scheduler: { lastExecution: status.lastExecution, lastAccumulationStats: status.lastAccumulationStats },
        hotGamesCount: accumulated.hotGamesCount,
        _accumulation: accumulated._accumulation,
      };
    },
  };
}
