// Odds watchlist: tells users when the price of a selection they watch moves or reaches
// their target. apps/worker runs it on a schedule with the odds it reads from the API
// (GET /api/sports/event/:id/odds).
export {
  createOddsEmailGate,
  DEFAULT_EMAIL_MIN_INTERVAL_MS,
  defaultOddsEmailGate,
  memoryGateStore,
  mergeMovements,
  PENDING_KEEP_MS,
  redisGateStore,
  significantMovements,
  type GateStore,
  type OddsEmailGate,
} from "./email-gate";
export { OddsEventNotFoundError } from "./errors";
export { DEFAULT_MARKET_TYPE, extractSelections, MARKET_TYPE_BY_SPORT, marketTypeFor, type OddsSelection } from "./extract";
export { detectMovement, ODDS_CHANGE_THRESHOLD, type OddsMovement, type WatchedSelection } from "./movement";
export {
  EXPIRED_ITEM_AFTER_START_MS,
  MAX_WATCHLIST_ITEMS,
  ODDS_FETCH_CONCURRENCY,
  runOddsWatchlist,
  SNAPSHOT_KEEP_MS,
  type OddsUser,
  type OddsWatchlistStats,
  type RunOddsWatchlistOptions,
} from "./run";
export {
  oddsMovementAlertContent,
  oddsMovementAlertSubject,
  oddsToAmount,
  sendOddsMovementEmail,
  type OddsMovementEmailDeps,
  type OddsMovementForEmail,
} from "../email/odds-movement-alert";
