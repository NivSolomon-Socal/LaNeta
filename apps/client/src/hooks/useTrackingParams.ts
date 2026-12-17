'use client';

import { useCallback } from 'react';
import { useUser } from '@/contexts/UserContext';
import { getStoredTrackingParam } from '@/lib/attribution';

/**
 * Appends var1 (network), var2 (clickId), and area (referredBy) to affiliate URLs.
 * Reads from the user's DB record first, else the 1-year cookies the proxy saved (src/lib/attribution.ts).
 * area is optional — incoming links don't always carry it.
 */
export function useTrackingParams() {
  const { user } = useUser();

  const appendTrackingParams = useCallback((url: string): string => {
    const network = user?.network || getStoredTrackingParam('var1');
    const clickId = user?.clickId || getStoredTrackingParam('var2');
    const area = user?.referredBy || getStoredTrackingParam('area');

    if (!network && !clickId) return url;

    const params = new URLSearchParams();
    if (network) params.set('var1', network);
    if (clickId) params.set('var2', clickId);
    if (area) params.set('area', area);

    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}${params.toString()}`;
  }, [user?.network, user?.clickId]);

  return { appendTrackingParams };
}
