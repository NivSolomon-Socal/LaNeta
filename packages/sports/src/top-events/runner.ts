import type { AccumulationStats, TopEventsPipeline } from "./pipeline";
import type { HotGame } from "./hot-game";

/**
 * One run of the scheduler at a time, with its last result (laneta-server
 * TopEventsScheduler: `isRunning`, `lastExecution`, `triggerNow`, `getStatus`).
 * The cron itself (`ACCUMULATION_CRON`) belongs to apps/worker, which calls `run()`.
 */
export interface TopEventsRun {
  timestamp: string;
  duration: string;
  success: boolean;
  error?: string;
  accumulation: AccumulationStats | null;
}

export interface TopEventsRunnerOptions {
  pipeline: Pick<TopEventsPipeline, "runAccumulation">;
  /** Sends the hot-game alert for games that were really new (laneta-server sendHotGameAlert). */
  onNewGames?: (games: HotGame[]) => Promise<void>;
  /** Called after every run, e.g. to emit the admin `scheduler:completed` event or report a failure. */
  onFinished?: (run: TopEventsRun) => void | Promise<void>;
  now?: () => Date;
}

export function createTopEventsRunner({ pipeline, onNewGames, onFinished, now = () => new Date() }: TopEventsRunnerOptions) {
  let running = false;
  let last: TopEventsRun | null = null;
  let lastStats: AccumulationStats | null = null;

  return {
    /** Runs the accumulation; "already_running" (and nothing else happens) when a run is going. */
    async run(): Promise<"completed" | "failed" | "already_running"> {
      if (running) return "already_running";
      running = true;
      const started = now();
      try {
        let outcome: TopEventsRun;
        try {
          const stats = await pipeline.runAccumulation(onNewGames);
          lastStats = stats;
          outcome = { timestamp: started.toISOString(), duration: `${((now().getTime() - started.getTime()) / 1000).toFixed(2)}s`, success: true, accumulation: stats };
        } catch (error) {
          outcome = {
            timestamp: started.toISOString(),
            duration: `${((now().getTime() - started.getTime()) / 1000).toFixed(2)}s`,
            success: false,
            error: error instanceof Error ? error.message : String(error),
            accumulation: null,
          };
        }
        last = outcome;
        await onFinished?.(outcome);
        return outcome.success ? "completed" : "failed";
      } finally {
        running = false;
      }
    },
    status: () => ({ isRunning: running, lastExecution: last, lastAccumulationStats: lastStats }),
  };
}

export type TopEventsRunner = ReturnType<typeof createTopEventsRunner>;
