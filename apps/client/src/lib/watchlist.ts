// Pure helpers for the watchlist screens (watchlist page and the profile's "Mis Cuotas" tab).

export const SPORT_ICONS: Record<string, string> = {
  FOOT: '⚽',
  BASK: '🏀',
  BASE: '⚾',
  TENN: '🎾',
  AMFO: '🏈',
  BOXI: '🥊',
}

export const sportIcon = (sportCode: string) => SPORT_ICONS[sportCode] ?? '⚽'

/** Groups items by event, keeping the order the items came in (the API sorts by start time). */
export function groupByEvent<T extends { eventId: string }>(items: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const group = groups.get(item.eventId)
    if (group) group.push(item)
    else groups.set(item.eventId, [item])
  }
  return [...groups]
}

/**
 * Items whose event hasn't started: what the server counts against the limit
 * (`startTime > now`). A list fetched a while ago can hold events that started since.
 */
export const upcomingCount = (items: { startTime: string | Date }[], now = new Date()) =>
  items.filter(item => new Date(item.startTime).getTime() > now.getTime()).length

export interface OddsMovement {
  direction: 'up' | 'down' | 'flat'
  /** Current minus initial, in decimal odds, rounded to 2 decimals. */
  change: number
  /** Change relative to the initial odds, in percent, rounded to 1 decimal. */
  changePercent: number
}

/** How the price moved since the user started watching; null when there is no current price. */
export function oddsMovement(initialOdds: number, currentOdds: number | null | undefined): OddsMovement | null {
  if (currentOdds == null || !(currentOdds > 0) || !(initialOdds > 0)) return null
  const change = Math.round((currentOdds - initialOdds) * 100) / 100
  const changePercent = Math.round(((currentOdds - initialOdds) / initialOdds) * 1000) / 10
  const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'flat'
  return { direction, change, changePercent: direction === 'flat' ? 0 : changePercent }
}

/** "+16.7%", "-5%", "0%". */
export const formatPercent = (percent: number) => `${percent > 0 ? '+' : ''}${percent}%`

/** "hace 5 min", "hace 2 h", "hace 1 d"; "justo ahora" under a minute. */
export function updatedAgo(snapshotAt: string | Date, now = new Date()): string {
  const minutes = Math.floor((now.getTime() - new Date(snapshotAt).getTime()) / 60_000)
  if (minutes < 1) return 'justo ahora'
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `hace ${hours} h`
  return `hace ${Math.floor(hours / 24)} d`
}

/** Countdown to kickoff: "2d 3h", "4h 10m", "25m"; "En curso" once started. */
export function timeUntil(start: string | Date, now = new Date()): string {
  const diff = new Date(start).getTime() - now.getTime()
  if (diff <= 0) return 'En curso'
  const days = Math.floor(diff / 86_400_000)
  const hours = Math.floor((diff % 86_400_000) / 3_600_000)
  if (days > 0) return `${days}d ${hours}h`
  const mins = Math.floor((diff % 3_600_000) / 60_000)
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

/** Kickoff within the next 3 hours: the card is highlighted. */
export const startsSoon = (start: string | Date, now = new Date()) => {
  const diff = new Date(start).getTime() - now.getTime()
  return diff > 0 && diff <= 3 * 3_600_000
}

// The feed names some selections in English.
const SELECTION_LABELS: Record<string, string> = {
  draw: 'Empate',
  tie: 'Empate',
  home: 'Local',
  away: 'Visitante',
  yes: 'Sí',
  no: 'No',
}

/** Spanish label for a selection name; team and player names pass through. */
export const selectionLabel = (name: string) => SELECTION_LABELS[name.trim().toLowerCase()] ?? name

// API error strings (laneta-server's, in English) to what the user reads.
const ERROR_MESSAGES: [RegExp, (match: RegExpMatchArray) => string][] = [
  [/watchlist limit reached \(max (\d+)\)/i, (m) => `Llegaste al límite de ${m[1]} cuotas en seguimiento. Elimina una para seguir otra.`],
  [/event has already started/i, () => 'El evento ya comenzó: ya no se puede seguir esta cuota.'],
  [/targetOdds must be/i, () => 'El objetivo debe ser una cuota mayor a 1.'],
  [/currentOdds must be/i, () => 'Esta cuota no está disponible ahora.'],
]

/** A Spanish message for an API error; a generic one when the error is unknown. */
export function watchlistErrorMessage(error: string | undefined, fallback = 'No se pudo actualizar tu lista. Inténtalo de nuevo.'): string {
  if (!error) return fallback
  for (const [pattern, message] of ERROR_MESSAGES) {
    const match = error.match(pattern)
    if (match) return message(match)
  }
  return fallback
}

export type TargetInput = { ok: true; value: number | null } | { ok: false; error: string }

/**
 * Reads the target odds the user typed: decimal odds above 1, a comma accepted as the
 * decimal point; empty clears the target. Rounded to 2 decimals like the feed's prices.
 */
export function parseTargetOdds(input: string): TargetInput {
  const text = input.trim().replace(',', '.')
  if (text === '') return { ok: true, value: null }
  if (!/^\d+(\.\d+)?$/.test(text)) return { ok: false, error: 'Escribe una cuota, por ejemplo 2.50' }
  const value = Math.round(Number(text) * 100) / 100
  if (!(value > 1)) return { ok: false, error: 'El objetivo debe ser mayor a 1' }
  return { ok: true, value }
}

/** Where the price stands against the target: reached or how far away (in decimal odds). */
export function targetStatus(
  initialOdds: number,
  currentOdds: number | null | undefined,
  targetOdds: number | null | undefined,
): 'reached' | 'pending' | null {
  if (!targetOdds) return null
  const price = currentOdds ?? initialOdds
  // The target is reached when the price got to it from the side it started on.
  const reached = targetOdds >= initialOdds ? price >= targetOdds : price <= targetOdds
  return reached ? 'reached' : 'pending'
}

/**
 * When the price has already reached or passed a new target (from the side it started
 * on), the alert can only come if the price moves back to it: the odds job alerts when
 * the price crosses the target between two checks. Says so, or null when nothing to say.
 */
export function passedTargetNotice(
  initialOdds: number,
  currentOdds: number | null | undefined,
  targetOdds: number
): string | null {
  const price = currentOdds ?? initialOdds
  if (targetStatus(initialOdds, price, targetOdds) !== 'reached') return null
  const now = price.toFixed(2)
  const target = targetOdds.toFixed(2)
  if (price > targetOdds) return `La cuota ya está en ${now}, por encima de tu objetivo: te avisaremos si baja hasta ${target}.`
  if (price < targetOdds) return `La cuota ya está en ${now}, por debajo de tu objetivo: te avisaremos si sube hasta ${target}.`
  return `La cuota ya está en ${target}: te avisaremos cuando vuelva a cruzarla.`
}
