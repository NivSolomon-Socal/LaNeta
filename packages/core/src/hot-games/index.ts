// Hot-game alerts: which hot games are new, which were already sent, and the email.
// apps/worker runs it on a schedule with the hot games it reads from GET /api/top-events.
export {
  HOT_GAME_ALERT_BATCH_SIZE,
  hotGameAlertContent,
  hotGameAlertSubject,
  sendHotGameAlertBurst,
  type HotGameAlertDeps,
  type HotGameAlertResult,
  type HotGameForEmail,
} from "../email/hot-game-alert";
export { runHotGameAlerts, type HotGameAlertRunOptions, type HotGameAlertStats } from "./run";
export {
  daysUntil,
  HOT_GAME_MAX_DAYS_AHEAD,
  HOT_GAME_MIN_DAYS_AHEAD,
  HOT_GAME_NEW_PER_RUN,
  selectNewHotGames,
  type HotGame,
  type SelectOptions,
} from "./select";
export { ALERTED_KEEP_AFTER_START_MS, memoryAlertedGamesStore, redisAlertedGamesStore, type AlertedGamesStore } from "./store";
