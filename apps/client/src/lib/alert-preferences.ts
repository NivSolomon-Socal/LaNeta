/**
 * `alerts` is the master switch and `oddsAlerts` a sub-switch: the server sends an odds alert
 * only when both are on (core `oddsAlertsEnabled`). The profile greys the odds switch while
 * the master is off.
 */
export const ODDS_ALERTS_NEEDS_MASTER_HINT = 'Activa "Alertas" para recibir alertas de cuotas'

/** The odds switch can't be changed while the master alerts switch is off. */
export const isOddsAlertsDisabled = (masterAlerts: boolean): boolean => !masterAlerts

/** Whether odds alerts really go out for the saved values (same rule as the server). */
export const oddsAlertsActive = (prefs: { alerts?: boolean | null; oddsAlerts?: boolean | null }): boolean =>
  prefs.alerts !== false && prefs.oddsAlerts !== false
