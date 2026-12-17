'use client'

import { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react'
import { useRouter, usePathname } from 'next/navigation'

const FADE_DURATION = 500
const MAX_LOADER_DURATION = 15000 // Safety fallback
const AUTO_DISMISS_DELAY = 600 // Auto-dismiss for pages that don't call pageReady()

interface NavigationLoaderContextValue {
  navigateTo: (href: string) => void
  pageReady: () => void
}

const NavigationLoaderContext = createContext<NavigationLoaderContextValue>({
  navigateTo: () => {},
  pageReady: () => {},
})

export function useNavigationLoader() {
  return useContext(NavigationLoaderContext)
}

export function NavigationLoaderProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [visible, setVisible] = useState(false)
  const [fading, setFading] = useState(false)
  const fallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fadeRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoDismissRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pageReadyCalledRef = useRef(false)
  const isNavigatingRef = useRef(false)

  const clearAllTimers = useCallback(() => {
    if (fallbackRef.current) clearTimeout(fallbackRef.current)
    if (fadeRef.current) clearTimeout(fadeRef.current)
    if (autoDismissRef.current) clearTimeout(autoDismissRef.current)
  }, [])

  const dismiss = useCallback(() => {
    clearAllTimers()
    isNavigatingRef.current = false
    setFading(true)
    fadeRef.current = setTimeout(() => {
      setVisible(false)
      setFading(false)
    }, FADE_DURATION)
  }, [clearAllTimers])

  const showLoader = useCallback(() => {
    clearAllTimers()
    pageReadyCalledRef.current = false
    isNavigatingRef.current = true
    setVisible(true)
    setFading(false)
    fallbackRef.current = setTimeout(dismiss, MAX_LOADER_DURATION)
  }, [clearAllTimers, dismiss])

  const navigateTo = useCallback(
    (href: string) => {
      // Skip if already on this page
      if (href === pathname) return
      showLoader()
      setTimeout(() => {
        router.push(href)
      }, 100)
    },
    [router, pathname, showLoader]
  )

  const pageReady = useCallback(() => {
    pageReadyCalledRef.current = true
    if (autoDismissRef.current) clearTimeout(autoDismissRef.current)
    if (visible && !fading) dismiss()
  }, [visible, fading, dismiss])

  // Auto-dismiss when pathname changes (fallback for pages that don't call pageReady)
  useEffect(() => {
    if (!isNavigatingRef.current) return
    // Pathname changed — the new page has mounted
    // Give pages a moment to call pageReady(); if they don't, auto-dismiss
    autoDismissRef.current = setTimeout(() => {
      if (!pageReadyCalledRef.current) {
        dismiss()
      }
    }, AUTO_DISMISS_DELAY)
    return () => {
      if (autoDismissRef.current) clearTimeout(autoDismissRef.current)
    }
  }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps

  // Intercept clicks on internal <a> tags to show the loader
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.defaultPrevented) return

      const anchor = (e.target as HTMLElement).closest('a')
      if (!anchor) return

      const href = anchor.getAttribute('href')
      if (!href) return

      // Skip external links, hash links, and special protocols
      if (
        href.startsWith('http') ||
        href.startsWith('#') ||
        href.startsWith('mailto:') ||
        href.startsWith('tel:')
      ) return

      // Skip if target is _blank or has download attribute
      if (anchor.target === '_blank' || anchor.hasAttribute('download')) return

      // Skip if already on this page
      if (href === pathname || href === pathname + '/') return

      // Internal navigation — show the loader and let Next.js handle the click
      showLoader()
    }

    document.addEventListener('click', handleClick, true)
    return () => document.removeEventListener('click', handleClick, true)
  }, [pathname, showLoader])

  return (
    <NavigationLoaderContext.Provider value={{ navigateTo, pageReady }}>
      {children}

      {visible && (
        <div
          className="fixed inset-0 z-[100] bg-bg-primary flex items-center justify-center transition-opacity duration-500"
          style={{ opacity: fading ? 0 : 1 }}
        >
          <div className="text-center px-4">
            <div className="text-5xl xs:text-6xl sm:text-8xl font-black text-transparent bg-clip-text bg-gradient-to-r from-accent-primary to-accent-premium mb-3 xs:mb-4 animate-pulse">
              LA NETA
            </div>
            <div className="flex items-center justify-center gap-1.5 mt-2">
              <span
                className="w-2 h-2 rounded-full bg-accent-primary animate-bounce"
                style={{ animationDelay: '0ms' }}
              />
              <span
                className="w-2 h-2 rounded-full bg-accent-primary animate-bounce"
                style={{ animationDelay: '150ms' }}
              />
              <span
                className="w-2 h-2 rounded-full bg-accent-primary animate-bounce"
                style={{ animationDelay: '300ms' }}
              />
            </div>
          </div>
        </div>
      )}
    </NavigationLoaderContext.Provider>
  )
}
