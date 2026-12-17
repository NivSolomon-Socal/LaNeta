'use client';

import { useEffect, useRef, useCallback } from 'react';
import { TRACKED_PARAMS, getStoredTrackingParam, storeTrackingParam } from '@/lib/tracking-params';

/**
 * Captures var1, var2 & area from URL query params on mount, persists them in localStorage
 * and a 1-year cookie (src/lib/tracking-params.ts),
 * and provides appendQueryParams to append stored values to any URL.
 */
export function useQueryParams() {
  const storedParams = useRef<Record<string, string>>({});

  // On mount: read from localStorage, then check current URL for new values
  useEffect(() => {
    for (const key of TRACKED_PARAMS) {
      const stored = getStoredTrackingParam(key);
      if (stored) {
        storedParams.current[key] = stored;
      }
    }

    // Check current URL params and persist if present
    const urlParams = new URLSearchParams(window.location.search);
    for (const key of TRACKED_PARAMS) {
      const value = urlParams.get(key);
      if (value) {
        storeTrackingParam(key, value);
        storedParams.current[key] = value;
      }
    }

    // PostHog cross-domain handoff: capture ph_did from URL into sessionStorage
    // so PostHogContext can pick it up even if a redirect strips the query string.
    const phDid = urlParams.get('ph_did');
    if (phDid) {
      sessionStorage.setItem('ph_did', phDid);
    }
  }, []);

  const appendQueryParams = useCallback((url: string): string => {
    const params = new URLSearchParams();

    for (const key of TRACKED_PARAMS) {
      const value = storedParams.current[key] || getStoredTrackingParam(key);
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
