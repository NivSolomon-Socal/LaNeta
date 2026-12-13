// Watchlist odds-movement alerts (laneta-server oddsWatchlistScheduler): the check and
// the email. apps/worker runs the check on a schedule and supplies the notifier and the queue.
export {
  checkOddsWatchlist,
  DEFAULT_MARKET_TYPE,
  MARKET_TYPE_BY_SPORT,
  MAX_WATCHLIST_BATCH,
  ODDS_CHANGE_THRESHOLD,
  ODDS_FETCH_CONCURRENCY,
  SNAPSHOT_KEEP_MS,
  WATCHLIST_KEEP_AFTER_START_MS,
  type OddsNotification,
  type OddsWatchlistDeps,
  type OddsWatchlistStats,
} from "./check";
export { extractSelections, type OddsSelection } from "./extract";
export {
  oddsMovementAlertContent,
  oddsMovementSubject,
  oddsToAmount,
  sendOddsMovementEmail,
  type OddsMovement,
  type OddsMovementEmailDeps,
  type OddsMovementRecipient,
  type QueuedEmailItem,
} from "../email/odds-movement";
