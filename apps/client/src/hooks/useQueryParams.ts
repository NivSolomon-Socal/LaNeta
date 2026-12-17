'use client';

import { useEffect, useRef, useCallback } from 'react';
import { landingParams } from '@/lib/capture-params';
import { TRACKED_PARAMS, captureTracking, pickTrackingParams, readStoredTracking } from '@/lib/tracking-params';

/**
 * Captures var1, var2 & area from URL query params on mount, persists them in localStorage
 * and a 1-year cookie (src/lib/tracking-params.ts; first click wins, var1 + var2 kept as one set),
 * and provides appendQueryParams to append stored values to any URL.
 */
export function useQueryParams() {
  const storedParams = useRef<Record<string, string>>({});

  // On mount: apply the URL's params to the stored set (first click wins) and keep
  // localStorage and the cookies in step with the result.
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    // Includes the params in Clerk's redirect_url (see landingParams).
    storedParams.current = captureTracking(
      pickTrackingParams(landingParams(window.location.search, window.location.origin)),
    );

    // PostHog cross-domain handoff: capture ph_did from URL into sessionStorage
    // so PostHogContext can pick it up even if a redirect strips the query string.
    const phDid = urlParams.get('ph_did');
    if (phDid) {
      sessionStorage.setItem('ph_did', phDid);
    }
  }, []);

  const appendQueryParams = useCallback((url: string): string => {
    const params = new URLSearchParams();
    const stored = Object.keys(storedParams.current).length ? storedParams.current : readStoredTracking();

    for (const key of TRACKED_PARAMS) {
      const value = stored[key];
      if (value) {
        params.set(key, value);
      }
    }

    const qs = params.toString();
    if (!qs) return url;
    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}${qs}`;
  }, []);

  return { appendQueryParams };
}
