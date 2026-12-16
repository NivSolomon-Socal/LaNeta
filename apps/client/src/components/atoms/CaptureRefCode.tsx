'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect } from 'react'
import { captureParams } from '@/lib/capture-params'

/**
 * Captures ?ref= and ?area= query params on sign-in/sign-up pages, where
 * Clerk can race with the global QueryParamCapture and drop the values
 * before they hit localStorage.
 */
export function CaptureRefCode() {
  const searchParams = useSearchParams()

  useEffect(() => {
    captureParams(searchParams, localStorage)
  }, [searchParams])

  return null
}
