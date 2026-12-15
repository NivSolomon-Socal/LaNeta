'use client';

import { useCallback } from 'react';
import { useUser } from '@/contexts/UserContext';

/**
 * Appends var1 (network), var2 (clickId), and area (referredBy) to affiliate URLs.
 * Reads from user DB record first, falls back to localStorage for unauthenticated users.
 * area is optional — incoming links don't always carry it.
 */
export function useTrackingParams() {
  const { user } = useUser();

  const appendTrackingParams = useCallback((url: string): string => {
    const hasWindow = typeof window !== 'undefined';
    const network = user?.network || (hasWindow ? localStorage.getItem('var1') : null);
    const clickId = user?.clickId || (hasWindow ? localStorage.getItem('var2') : null);
    const area = user?.referredBy || (hasWindow ? localStorage.getItem('area') : null);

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
