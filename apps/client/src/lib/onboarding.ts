import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'
import { DEFAULT_PHONE_COUNTRY, PHONE_COUNTRIES } from './phone'

/**
 * Onboarding steps, in order. Each one is a URL: /onboarding?step=<id>.
 * "time", "phone" and "alerts" collect required fields; the API names a missing one
 * by the same id (GET /api/user/me → missingFields, 403 "Onboarding incomplete").
 */
export const ONBOARDING_STEPS = ['budget', 'accounts', 'time', 'phone', 'alerts'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

export const REQUIRED_STEPS: readonly OnboardingStep[] = ['time', 'phone', 'alerts']

/** The API's error for a player who must finish onboarding first (apps/api/lib/auth.ts). */
export const ONBOARDING_INCOMPLETE_ERROR = 'Onboarding incomplete'

/** Pages a signed-in user can open without finishing onboarding. */
export const NEVER_REDIRECT_PATHS = ['/onboarding', '/privacy-policy', '/terms-of-use', '/unsubscribe']

export function isNeverRedirectPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false
  if (pathname.startsWith('/sign-in') || pathname.startsWith('/sign-up')) return true
  return NEVER_REDIRECT_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

export function parseStep(value: string | null | undefined): OnboardingStep | null {
  return ONBOARDING_STEPS.find((s) => s === value) ?? null
}

/** What onboarding needs to know about the user (a subset of GET /api/user/me). */
export interface OnboardingUser {
  onboardingCompleted: boolean
  phoneNumber?: string | null
  /** From the API; missing while the API doesn't send it yet. */
  missingFields?: string[]
}

/**
 * The user's missing required steps, in onboarding order. Uses the API's
 * missingFields; without it, falls back to what the client can see: every
 * required step before onboarding, then only the phone number.
 */
export function missingSteps(user: OnboardingUser): OnboardingStep[] {
  const fromApi = user.missingFields?.map(parseStep).filter((s): s is OnboardingStep => s !== null)
  if (fromApi) return ONBOARDING_STEPS.filter((s) => fromApi.includes(s))
  if (!user.onboardingCompleted) return [...REQUIRED_STEPS]
  return user.phoneNumber?.trim() ? [] : ['phone']
}

/**
 * - new: hasn't onboarded; the full flow, saved with POST /api/user/onboarding.
 * - full: onboarded, but 2+ required fields missing; the full flow prefilled with
 *   earlier answers, saved with PATCH /api/user/me.
 * - single: onboarded, exactly 1 missing; only that step, saved with PATCH /api/user/me.
 * - done: nothing missing.
 */
export type OnboardingMode = 'new' | 'full' | 'single' | 'done'

export function onboardingMode(user: OnboardingUser): OnboardingMode {
  if (!user.onboardingCompleted) return 'new'
  const missing = missingSteps(user)
  if (missing.length === 0) return 'done'
  return missing.length === 1 ? 'single' : 'full'
}

/**
 * A `next` value that is safe to send the user to after onboarding: a path on this
 * site ("/watchlist?x=1"), never another origin ("//evil.com", "https://…", "/\evil").
 */
export function safeNext(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null
  if (/[\u0000-\u001f]/.test(value)) return null
  if (value === '/onboarding' || value.startsWith('/onboarding?') || value.startsWith('/onboarding/')) return null
  return value
}

export function onboardingUrl(step: OnboardingStep, next?: string | null): string {
  const params = new URLSearchParams({ step })
  const safe = safeNext(next)
  if (safe) params.set('next', safe)
  return `/onboarding?${params.toString()}`
}

/**
 * Where to send a signed-in user, or null to let them stay.
 * `currentUrl` (path + query) becomes `next` in single-step mode, so they come back to it.
 */
export function onboardingRedirect(user: OnboardingUser, pathname: string, currentUrl: string = pathname): string | null {
  if (isNeverRedirectPath(pathname)) return null
  const mode = onboardingMode(user)
  if (mode === 'done') return null
  if (mode === 'single') return onboardingUrl(missingSteps(user)[0], currentUrl)
  return onboardingUrl('budget')
}

/**
 * The step to show for `requested` (the ?step= value). Single mode always shows the one
 * missing step. Otherwise an unknown value means the first step, and a step can't be
 * opened before the steps it depends on are valid (budget amount, phone number).
 */
export function resolveStep(
  requested: string | null | undefined,
  mode: Exclude<OnboardingMode, 'done'>,
  missing: OnboardingStep[],
  valid: { budget: boolean; phone: boolean },
): OnboardingStep {
  if (mode === 'single') return missing[0] ?? 'budget'
  const step = parseStep(requested) ?? 'budget'
  const index = ONBOARDING_STEPS.indexOf(step)
  if (index > ONBOARDING_STEPS.indexOf('budget') && !valid.budget) return 'budget'
  if (index > ONBOARDING_STEPS.indexOf('phone') && !valid.phone) return 'phone'
  return step
}

export function isValidBudget(amount: string): boolean {
  const n = parseFloat(amount)
  return !isNaN(n) && n >= 0 && n <= 1_000_000
}

/** Values the onboarding form starts from when it is prefilled with the user's earlier answers. */
export interface OnboardingPrefill {
  amountToBet: string
  customAmount: boolean
  existingAccounts: string[]
  timeToSpend: string
  oddsAlerts: boolean
  alerts: boolean
  sportsAlerts: boolean
  weeklyDigest: boolean
  promotions: boolean
  phoneCountry: CountryCode
  phoneInput: string
}

export interface PrefillSource {
  amountToBet: number
  existingAccounts: string[]
  timeToSpendMinutes: number
  oddsAlerts: boolean
  alerts: boolean
  emailPreferences: { sportsAlerts: boolean; weeklyDigest: boolean; promotions: boolean }
  phoneNumber?: string | null
}

/** The time option closest to `minutes` (ties go to the shorter one). */
export function closestTimeOption<T extends { minutes: number }>(minutes: number, options: readonly T[]): T {
  return options.reduce((best, o) => (Math.abs(o.minutes - minutes) < Math.abs(best.minutes - minutes) ? o : best))
}

/** A stored E.164 number as the picker's country and the national number, or the defaults. */
export function splitPhone(e164: string | null | undefined): { country: CountryCode; national: string } {
  const parsed = e164 ? parsePhoneNumberFromString(e164) : undefined
  if (!parsed) return { country: DEFAULT_PHONE_COUNTRY, national: '' }
  const inPicker = parsed.country && PHONE_COUNTRIES.some((c) => c.code === parsed.country)
  // A country the picker doesn't list keeps its "+code" in the input, so it still reads right.
  return inPicker
    ? { country: parsed.country as CountryCode, national: parsed.formatNational() }
    : { country: DEFAULT_PHONE_COUNTRY, national: parsed.formatInternational() }
}

export function prefillFromUser(
  user: PrefillSource,
  options: { budgetPresets: readonly number[]; timeOptions: readonly { value: string; minutes: number }[] },
): OnboardingPrefill {
  const phone = splitPhone(user.phoneNumber)
  return {
    amountToBet: String(user.amountToBet),
    customAmount: !options.budgetPresets.includes(user.amountToBet),
    existingAccounts: [...user.existingAccounts],
    timeToSpend: closestTimeOption(user.timeToSpendMinutes, options.timeOptions).value,
    oddsAlerts: user.oddsAlerts,
    alerts: user.alerts,
    sportsAlerts: user.emailPreferences.sportsAlerts,
    weeklyDigest: user.emailPreferences.weeklyDigest,
    promotions: user.emailPreferences.promotions,
    phoneCountry: phone.country,
    phoneInput: phone.national,
  }
}

/** True for the API's 403 that means "finish onboarding first". */
export function isOnboardingIncompleteBody(status: number, body: unknown): body is { missingFields?: string[] } {
  return (
    status === 403 &&
    typeof body === 'object' &&
    body !== null &&
    (body as { error?: unknown }).error === ONBOARDING_INCOMPLETE_ERROR
  )
}
