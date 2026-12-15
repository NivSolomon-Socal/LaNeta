'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect } from 'react'

/**
 * Captures ?ref= and ?area= query params on sign-in/sign-up pages, where
 * Clerk can race with the global QueryParamCapture and drop the values
 * before they hit localStorage.
 */
export function CaptureRefCode() {
  const searchParams = useSearchParams()

  useEffect(() => {
    const area = searchParams.get('area')
    if (area) {
      localStorage.setItem('area', area)
      console.log('[CaptureRefCode] Saved area to localStorage:', area)
    }
  }, [searchParams])

  return null
}
