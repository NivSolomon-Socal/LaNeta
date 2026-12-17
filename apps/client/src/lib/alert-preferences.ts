/**
 * `alerts` is the email-alerts flag, not a master switch. Hot-game emails need `alerts` and
 * `sportsAlerts` (core `sendHotGameAlertBurst`), so the profile greys "Alertas deportivas" while
 * it is off. Odds alerts in the app depend on `oddsAlerts` only; odds emails need `alerts` too
 * (core `oddsEmailsEnabled`). The weekly digest and promotions have their own flags.
 */
/** "Alertas por correo" (`alerts`) covers hot-game emails, odds emails and campaigns. */
export const EMAIL_ALERTS_DESCRIPTION = 'Correos de juegos calientes, movimientos de cuotas y novedades de La Neta'

/** Odds alerts go out in the app; offline users are emailed only while `alerts` is on too. */
export const ODDS_ALERTS_DESCRIPTION = 'En la app en tiempo real; por correo si tienes activadas las alertas por correo'

export const SPORTS_ALERTS_NEEDS_EMAIL_HINT = 'Activa "Alertas por correo" para recibir alertas deportivas'

/** The sports switch can't be changed while email alerts are off. */
export const isSportsAlertsDisabled = (emailAlerts: boolean): boolean => !emailAlerts

/** Whether hot-game emails really go out for the saved values (same rule as the server). */
export const sportsAlertsActive = (prefs: { alerts?: boolean | null; sportsAlerts?: boolean | null }): boolean =>
  prefs.alerts === true && prefs.sportsAlerts === true
