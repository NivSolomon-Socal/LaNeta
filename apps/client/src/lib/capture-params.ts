/** Query params the sign-in/sign-up pages persist: area, and ref (the referral code applied by RewardsAvailabilityProvider). */
export const CAPTURED_PARAMS = ['area', 'ref'] as const

/** Saves each captured param that is present in the URL; returns the keys it saved. */
export function captureParams(
  params: { get(key: string): string | null },
  storage: { setItem(key: string, value: string): void },
): string[] {
  const saved: string[] = []
  for (const key of CAPTURED_PARAMS) {
    const value = params.get(key)
    if (value) {
      storage.setItem(key, value)
      saved.push(key)
    }
  }
  return saved
}
