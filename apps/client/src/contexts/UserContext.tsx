'use client'

import { createContext, useContext, useEffect, useRef, useState, ReactNode, useCallback } from 'react'
import { useAuth } from '@clerk/nextjs'
import { useRouter, usePathname } from 'next/navigation'
import posthog from 'posthog-js'
import { isNeverRedirectPath, isOnboardingIncompleteBody, onboardingRedirect } from '@/lib/onboarding'
import { isTransientFailure, meRetryDelayMs } from '@/lib/user-retry'
import { getStoredTrackingParam } from '@/lib/tracking-params'

export interface User {
  id: string
  clerkId: string
  email: string
  firstName: string
  lastName: string
  imageUrl: string
  timeZone: string | null
  language: 'spanish' | 'english'
  amountToBet: number
  timeToSpendMinutes: number
  alerts: boolean
  oddsAlerts: boolean
  existingAccounts: string[]
  emailPreferences: {
    sportsAlerts: boolean
    weeklyDigest: boolean
    promotions: boolean
  }
  subscription: {
    name: string
    type: string
  } | null
  onboardingCompleted: boolean
  /** E.164, or null for users from before it was required. */
  phoneNumber: string | null
  /** Required onboarding fields without a value, as /onboarding?step= names (from the API). */
  missingFields?: string[]
  clickId: string | null
  network: string | null
  createdAt: string
  referredBy: string | null
}

interface UserContextType {
  user: User | null
  loading: boolean
  error: string | null
  isBanned: boolean
  refetch: () => Promise<void>
}

const UserContext = createContext<UserContextType | undefined>(undefined)

interface UserProviderProps {
  children: ReactNode
}

/** The page's path and query, kept as `next` when a user is sent to a single onboarding step. */
function currentUrl(pathname: string): string {
  return typeof window === 'undefined' ? pathname : `${window.location.pathname}${window.location.search}`
}

export function UserProvider({ children }: UserProviderProps) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isBanned, setIsBanned] = useState(false)
  const [isRedirecting, setIsRedirecting] = useState(false)
  const { isSignedIn, isLoaded, getToken } = useAuth()
  const router = useRouter()
  const pathname = usePathname()

  // fetchUser doesn't depend on the path, so /me isn't fetched again on every navigation:
  // that spent the rate limit and, on any failure, hid the page.
  const userRef = useRef<User | null>(null)
  userRef.current = user
  /** Bumped by each fetchUser; a superseded one (e.g. signed out meanwhile) drops its result. */
  const fetchIdRef = useRef(0)

  const fetchUser = useCallback(async () => {
    const fetchId = ++fetchIdRef.current

    if (!isSignedIn) {
      if (typeof window !== 'undefined' && posthog.__loaded) {
        posthog.reset()
      }
      setUser(null)
      setLoading(false)
      return
    }

    let token: string | null = null
    try {
      setLoading(true)
      setError(null)

      // Passing failures (429, 5xx, network) are retried with backoff before giving up.
      let response: Response | undefined
      let data: any
      for (let attempt = 0; ; attempt++) {
        response = undefined
        data = undefined
        try {
          token = await getToken()
          response = await fetch('/api/user/me', {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          })
          data = await response.json()
        } catch {
          // Network error or a non-JSON body (e.g. a gateway error page): retried as transient.
        }
        if (fetchId !== fetchIdRef.current) return
        const status = response && data !== undefined ? response.status : undefined
        if (status !== undefined && !isTransientFailure(status)) break
        const delay = meRetryDelayMs(attempt, status, response?.headers.get('Retry-After'))
        if (delay === null) break
        await new Promise((resolve) => setTimeout(resolve, delay))
        if (fetchId !== fetchIdRef.current) return
      }

      if (!response || data === undefined) {
        throw new Error('Failed to fetch user')
      }

      if (response.status === 403 && data.error === 'Your account has been suspended') {
        setIsBanned(true)
        setUser(null)
        setLoading(false)
        return
      }

      if (data.success && data.user) {
        setUser(data.user)

        if (typeof window !== 'undefined' && posthog.__loaded) {
          posthog.identify(data.user.id, {
            email: data.user.email,
            firstName: data.user.firstName,
            lastName: data.user.lastName,
            clerkId: data.user.clerkId,
            onboardingCompleted: data.user.onboardingCompleted,
            subscription: data.user.subscription?.name ?? 'free',
            language: data.user.language,
            timeZone: data.user.timeZone,
          })
        }

        // Send tracking params (localStorage, else the 1-year cookie) if not already saved
        if (!data.user.clickId && !data.user.network) {
          const var1 = getStoredTrackingParam('var1')
          const var2 = getStoredTrackingParam('var2')
          const area = getStoredTrackingParam('area') // referral code
          if (var1 || var2 || area) {
            fetch('/api/user/tracking', {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                network: var1 || undefined,
                clickId: var2 || undefined,
                area: area || undefined,
              }),
            }).catch(() => {})
          }
        }

        // A referral code saved at signup (localStorage 'ref') is applied by
        // RewardsAvailabilityProvider, once the rewards API is available.

        // Onboarding not done or a required field missing: the redirect effect below
        // sends the player on once the user is set.
      } else {
        setError(data.error || 'Failed to fetch user')
        // Still failing after the retries: a player already loaded keeps their session
        // (the next refetch can recover). An answer that won't change (401, 404, 409) clears it.
        if (!userRef.current || !isTransientFailure(response.status)) setUser(null)
      }
    } catch (err) {
      setError('Failed to fetch user')
      // Network down even after the retries: keep a player already loaded.
      if (!userRef.current) setUser(null)
    } finally {
      if (fetchId === fetchIdRef.current) setLoading(false)
    }
  }, [isSignedIn, getToken])

  useEffect(() => {
    if (isLoaded) {
      fetchUser()
    }
  }, [isLoaded, isSignedIn, fetchUser])

  // Reset redirecting state when pathname changes
  useEffect(() => {
    setIsRedirecting(false)
  }, [pathname])

  // Onboarding not done, or a required field missing (e.g. the phone number): to the start
  // of onboarding, or straight to the one missing step. Runs when the user loads and on
  // every navigation, from the user already loaded (/me isn't fetched per page).
  useEffect(() => {
    if (!user || loading) return
    const path = pathname ?? '/'
    const target = onboardingRedirect(user, path, currentUrl(path))
    if (target) {
      setIsRedirecting(true)
      router.replace(target)
    }
  }, [pathname, user, loading, router])

  const refetch = useCallback(async () => {
    await fetchUser()
  }, [fetchUser])

  // The API answers 403 "Onboarding incomplete" to a player who must finish onboarding
  // (apps/api withAuth). Whatever page made the call, send them to the right step.
  // fetch is wrapped while signed in, so every caller (services, hooks, pages) is covered.
  const onIncompleteRef = useRef<(missingFields?: string[]) => void>(() => {})
  onIncompleteRef.current = (missingFields) => {
    if (isNeverRedirectPath(pathname)) return
    if (!user) {
      void fetchUser()
      return
    }
    const target = onboardingRedirect({ ...user, missingFields: missingFields ?? user.missingFields }, pathname ?? '/', currentUrl(pathname ?? '/'))
    if (target) {
      setIsRedirecting(true)
      router.replace(target)
    }
  }

  useEffect(() => {
    if (!isSignedIn || typeof window === 'undefined') return
    const original = window.fetch
    const wrapped: typeof fetch = async (...args) => {
      const response = await original(...args)
      if (response.status === 403) {
        response
          .clone()
          .json()
          .then((body: unknown) => {
            if (isOnboardingIncompleteBody(403, body)) onIncompleteRef.current(body.missingFields)
          })
          .catch(() => {})
      }
      return response
    }
    window.fetch = wrapped
    return () => {
      if (window.fetch === wrapped) window.fetch = original
    }
  }, [isSignedIn])

  const neverRedirect = isNeverRedirectPath(pathname)

  // Show nothing while redirecting to prevent flash of protected content
  if (isRedirecting) {
    return null
  }

  // Show suspended screen
  if (isBanned) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="text-center max-w-md space-y-4">
          <div className="text-6xl">🚫</div>
          <h1 className="text-2xl font-bold text-foreground">Cuenta suspendida</h1>
          <p className="text-muted-foreground">
            Tu cuenta ha sido suspendida por violar nuestras normas de comunidad.
            Si crees que esto es un error, contacta a soporte <a href="mailto:notifications@laneta.ai">notifications@laneta.ai</a>.
          </p>
        </div>
      </div>
    )
  }

  // Protected pages fail closed for a signed-in user: nothing while the user loads or
  // a redirect is due, and a retry screen (not the page) when the user can't be loaded.
  // Before Clerk has loaded (isSignedIn undefined) pages render, so the landing page is
  // still server-rendered; any API call they make meanwhile gets the API's 403 above.
  if (isSignedIn && !neverRedirect) {
    // A refetch with a user already loaded (e.g. after saving the profile) keeps the page.
    if ((loading && !user) || (user && onboardingRedirect(user, pathname ?? '/'))) return null
    if (!user) {
      // Inline styles: Tailwind doesn't scan src/contexts, so its classes here would be missing.
      return (
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#050505', padding: '0 16px' }}>
          <div style={{ textAlign: 'center', maxWidth: 448 }}>
            <h1 style={{ fontSize: 24, fontWeight: 700, color: '#FFFFFF', marginBottom: 12 }}>No pudimos cargar tu cuenta</h1>
            <p style={{ color: '#A1A1AA', marginBottom: 24 }}>Revisa tu conexión e inténtalo de nuevo.</p>
            <button
              type="button"
              onClick={() => void refetch()}
              style={{ padding: '12px 24px', borderRadius: 12, fontSize: 14, fontWeight: 700, color: '#FFFFFF', background: 'linear-gradient(90deg, #FF6B35, #CF3E81)', border: 'none', cursor: 'pointer' }}
            >
              Reintentar
            </button>
          </div>
        </div>
      )
    }
  }

  return (
    <UserContext.Provider value={{ user, loading, error, isBanned, refetch }}>
      {children}
    </UserContext.Provider>
  )
}

export function useUser() {
  const context = useContext(UserContext)
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider')
  }
  return context
}
