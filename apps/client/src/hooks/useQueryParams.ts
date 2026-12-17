'use client';

import { useEffect, useRef, useCallback } from 'react';
import { TRACKED_PARAMS, readStoredTracking } from '@/lib/attribution';

/**
 * Provides appendQueryParams, which appends the stored var1, var2 & area (the 1-year cookies the
 * proxy saves, src/lib/attribution.ts) to any URL, and keeps PostHog's ph_did handoff.
 */
export function useQueryParams() {
  const storedParams = useRef<Record<string, string>>({});

  // On mount: read the stored set (the proxy already saved this page's params).
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    storedParams.current = readStoredTracking();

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
