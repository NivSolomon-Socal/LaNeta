/**
 * `alerts` is the email-alerts flag, not a master switch. Hot-game emails need `alerts` and
 * `sportsAlerts` (core `sendHotGameAlertBurst`), so the profile greys "Alertas deportivas" while
 * it is off. Odds alerts depend on `oddsAlerts` only, and the weekly digest and promotions have
 * their own flags.
 */
export const SPORTS_ALERTS_NEEDS_EMAIL_HINT = 'Activa "Alertas por correo" para recibir alertas deportivas'

/** The sports switch can't be changed while email alerts are off. */
export const isSportsAlertsDisabled = (emailAlerts: boolean): boolean => !emailAlerts

/** Whether hot-game emails really go out for the saved values (same rule as the server). */
export const sportsAlertsActive = (prefs: { alerts?: boolean | null; sportsAlerts?: boolean | null }): boolean =>
  prefs.alerts === true && prefs.sportsAlerts === true
