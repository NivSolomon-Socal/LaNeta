'use client'

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { hasPendingRef } from '@/lib/attribution'
import { REWARDS_UNAVAILABLE_TEXT, REWARDS_RETRY_MS, rewardsStatusFromResponse, type RewardsStatus } from '@/lib/rewards-availability'

interface RewardsAvailability {
  status: RewardsStatus
  /** True only once the rewards API answered: every rewards call and control waits for it. */
  available: boolean
  /** Tooltip / aria text for disabled rewards controls. */
  unavailableText: string
}

const RewardsAvailabilityContext = createContext<RewardsAvailability>({
  status: 'checking',
  available: false,
  unavailableText: REWARDS_UNAVAILABLE_TEXT,
})

/**
 * One GET /api/rewards/progress, shared by every rewards feature (header
 * points, banner, menus, /rewards, feedback, referral). While it answers with an error,
 * those features stay visible but disabled, and make no calls of their own. It turns
 * itself back on once the rewards API exists: no setting to change.
 */
export function RewardsAvailabilityProvider({ children }: { children: ReactNode }) {
  const { user } = useUser()
  const { getToken } = useAuth()
  // The decided status; `failing` marks a temporary failure while it is still being probed,
  // shown as 'error'. Kept apart so marking the failure doesn't start a new probe at once.
  const [decided, setDecided] = useState<Exclude<RewardsStatus, 'error'>>('checking')
  const [failing, setFailing] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const status: RewardsStatus = decided === 'checking' && failing ? 'error' : decided
  const userId = user?.id
  const referralInFlight = useRef(false)

  useEffect(() => {
    if (!userId || decided !== 'checking') return
    // An "unavailable" answer is remembered for a few minutes, so reloads don't call the
    // missing API again; it is checked again after that, so it turns on soon after the API exists.
    if (isRecentlyUnavailable()) {
      setDecided('unavailable')
      return
    }
    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    ;(async () => {
      let httpStatus: number | undefined
      try {
        const token = await getToken()
        if (!token) return
        const res = await fetch('/api/rewards/progress', { headers: { Authorization: `Bearer ${token}` } })
        httpStatus = res.status
      } catch {
        httpStatus = undefined
      }
      const next = rewardsStatusFromResponse(httpStatus)
      if (next === 'unavailable') rememberUnavailable()
      if (cancelled || !next) return
      // A temporary failure (rate limit, server or network error) is not "unavailable": show an
      // error and probe again.
      if (next === 'error') {
        setFailing(true)
        retryTimer = setTimeout(() => setAttempt((n) => n + 1), REWARDS_RETRY_MS)
        return
      }
      setFailing(false)
      setDecided(next)
    })()
    return () => {
      cancelled = true
      clearTimeout(retryTimer)
    }
  }, [userId, getToken, decided, attempt])

  // An invite code saved by the proxy (cookie `laneta_ref`, 30 days) is applied once rewards works.
  // The browser only asks: the client's apply-referral route reads the cookie, keeps it to accounts
  // created after it was saved, sends it to the API and clears it once accepted or refused.
  // One request at a time: the legacy API counts each accepted request as a sign-up.
  useEffect(() => {
    if (!userId || decided !== 'available' || referralInFlight.current || !hasPendingRef()) return
    referralInFlight.current = true
    ;(async () => {
      try {
        const token = await getToken()
        if (!token) return
        await fetch('/api/rewards/apply-referral', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      } catch {
        // Kept for the next session.
      } finally {
        referralInFlight.current = false
      }
    })()
  }, [userId, decided, getToken])

  return (
    <RewardsAvailabilityContext.Provider
      value={{ status, available: status === 'available', unavailableText: REWARDS_UNAVAILABLE_TEXT }}
    >
      {children}
    </RewardsAvailabilityContext.Provider>
  )
}

export const useRewardsAvailability = () => useContext(RewardsAvailabilityContext)

const UNAVAILABLE_KEY = 'laneta_rewards_unavailable_at'
const UNAVAILABLE_TTL_MS = 5 * 60 * 1000

function isRecentlyUnavailable(): boolean {
  try {
    const at = Number(sessionStorage.getItem(UNAVAILABLE_KEY))
    return Number.isFinite(at) && at > 0 && Date.now() - at < UNAVAILABLE_TTL_MS
  } catch {
    return false
  }
}

function rememberUnavailable() {
  try {
    sessionStorage.setItem(UNAVAILABLE_KEY, String(Date.now()))
  } catch {
    // Storage blocked: the check simply runs on each page load.
  }
}
