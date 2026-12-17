'use client';

import { useEffect, useRef, useCallback } from 'react';
import { TRACKED_PARAMS, landingParams } from '@/lib/capture-params';

/**
 * Captures var1 & var2 from URL query params on mount, persists them in localStorage,
 * and provides appendQueryParams to append stored values to any URL.
 */
export function useQueryParams() {
  const storedParams = useRef<Record<string, string>>({});

  // On mount: read from localStorage, then check current URL for new values
  useEffect(() => {
    for (const key of TRACKED_PARAMS) {
      const stored = localStorage.getItem(key);
      if (stored) {
        storedParams.current[key] = stored;
      }
    }

    // Check current URL params (and those in Clerk's redirect_url, see landingParams) and persist if present
    const urlParams = landingParams(window.location.search, window.location.origin);
    for (const key of TRACKED_PARAMS) {
      const value = urlParams.get(key);
      if (value) {
        localStorage.setItem(key, value);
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
      const value = storedParams.current[key] || localStorage.getItem(key);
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
