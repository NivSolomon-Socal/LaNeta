import { SportsError } from "../errors";
import type { SportsBody, SportsProvider } from "../provider";
import { createTopEventsPipeline, type TopEventsPipelineOptions } from "../top-events/pipeline";
import { createTopEventsRunner, type TopEventsRunner } from "../top-events/runner";
import type { OddsFeedClient, Raw } from "./client";
import { allMarketsForEvent, createOddsFeed } from "./feed";

/**
 * A SportsProvider that reads the odds feed itself (laneta-server's own path),
 * for deployments that don't use the La Neta sports service. Raw feed routes come
 * from `createOddsFeed`; top events and event markets are built here.
 *
 * Top events keep laneta-server's field names (`event_id`, `league_name`,
 * `sport_code`, `event_start_time`, `byLeague`, `hotGames`, `_accumulation`) and
 * also carry the sports service's (`id`, `name`, `league`, `sport`, `start_time`)
 * so admin hot games and the worker read either source the same way.
 */

const SPORT_NAMES: Record<string, string> = {
  FOOT: "football",
  AMFO: "american-football",
  BASK: "basketball",
  TENN: "tennis",
  BASE: "baseball",
  ESPS: "esports",
  BOXI: "boxing",
  POLI: "politics",
};
const sportName = (code: string | undefined) => (code ? (SPORT_NAMES[code] ?? code.toLowerCase()) : undefined);

const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

type Item = Record<string, unknown>;

/** Adds the sports service's field names next to laneta-server's. */
const withServiceNames = <T extends Item>(item: T): T & Item => ({
  id: item.event_id,
  name: item.event_name ?? item.name,
  league: item.league_name,
  sport: sportName(item.sport_code as string | undefined),
  ...item,
  start_time: item.event_start_time ?? item.start_time,
});

export interface OddsFeedProviderOptions extends Omit<TopEventsPipelineOptions, "feed"> {
  client: OddsFeedClient;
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
      return {
        ...body,
        events: (body as { events?: Item[] }).events?.map(withServiceNames),
        byLeague: Object.fromEntries(Object.entries((body as { byLeague?: Record<string, Item[]> }).byLeague ?? {}).map(([league, events]) => [league, events.map(withServiceNames)])),
        hotGames: body.hotGames.map((game) => withServiceNames({ ...game })),
      } as unknown as SportsBody;
    },

    /** One event with all its markets: `{ data: { event: { id, name, start_time, league, markets[] } } }`. */
    async eventMarkets(eventId): Promise<SportsBody> {
      const data: Raw = await allMarketsForEvent(client, eventId);
      for (const sbClass of arr<Raw>(data.Sport?.SBClass)) {
        for (const sbType of arr<Raw>(sbClass.SBType)) {
          const ev = arr<Raw>(sbType.Ev)[0];
          if (!ev) continue;
          return {
            success: true,
            data: {
              event: {
                id: ev.ev_id ?? eventId,
                name: ev.des || ev.name,
                start_time: ev.start_time,
                sport: sportName(data.Sport.sport_code),
                league: sbType.name || sbType.des,
                markets: arr<Raw>(ev.Mkt).map((m) => ({
                  id: m.mkt_id || m.id,
                  name: m.name || m.des || "",
                  type: m.mkt_sort,
                  selections: arr<Raw>(m.Seln || m.Sel).map((s) => ({
                    name: s.name || s.des,
                    price: Number.parseFloat(s.Price?.dec_prc ?? "") || null,
                    bet_ref: s.Price?.bet_ref ?? null,
                    ...(s.hcp && { handicap: s.hcp }),
                  })),
                })),
              },
            },
          };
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
