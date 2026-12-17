'use client'

import { createContext, useContext, useEffect, ReactNode, Suspense } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import posthog from 'posthog-js'

const PostHogContext = createContext<typeof posthog | null>(null)

let initialized = false

function initPostHog() {
  if (initialized || typeof window === 'undefined') return
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY
  if (!key) return

  posthog.init(key, {
    api_host: '/ingest',
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://eu.posthog.com',
    person_profiles: 'identified_only',
    capture_pageview: false,
    capture_pageleave: true,
    autocapture: true,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: '[data-private]',
    },
    capture_exceptions: true,
    loaded: (ph) => {
      if (process.env.NODE_ENV === 'development') {
        ph.debug(false)
      }
    },
  })
  initialized = true
}

function PostHogPageviewTracker() {
  const pathname = usePathname()
  const searchParams = useSearchParams()

  useEffect(() => {
    if (typeof window === 'undefined' || !initialized) return

    const phDid = searchParams?.get('ph_did') || sessionStorage.getItem('ph_did')
    if (phDid) {
      const current = posthog.get_distinct_id?.()
      const isAlreadyIdentified = posthog._isIdentified?.()
      if (!isAlreadyIdentified && current !== phDid) {
        posthog.identify(phDid)
      }
      if (searchParams?.get('ph_did')) {
        sessionStorage.setItem('ph_did', phDid)
      }
    }
  }, [searchParams])

  useEffect(() => {
    if (typeof window === 'undefined' || !initialized || !pathname) return
    const qs = searchParams?.toString()
    const url = window.origin + pathname + (qs ? `?${qs}` : '')
    posthog.capture('$pageview', { $current_url: url })
  }, [pathname, searchParams])

  return null
}

export function PostHogProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    initPostHog()
  }, [])

  return (
    <PostHogContext.Provider value={posthog}>
      <Suspense fallback={null}>
        <PostHogPageviewTracker />
      </Suspense>
      {children}
    </PostHogContext.Provider>
  )
}

export function usePostHog() {
  const ctx = useContext(PostHogContext)
  if (!ctx) {
    throw new Error('usePostHog must be used within a PostHogProvider')
  }
  return ctx
}
