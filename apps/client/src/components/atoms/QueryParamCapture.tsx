'use client';

import { useEffect } from 'react';
import { useQueryParams } from '@/hooks/useQueryParams';
import { migrateLegacyStorage } from '@/lib/attribution';

/**
 * Mounted in the root layout. Attribution (var1/var2/area, ref) is saved by the proxy as cookies
 * (src/lib/attribution.ts); here, values older builds left in localStorage are moved into them once.
 */
export function QueryParamCapture() {
  useQueryParams();
  useEffect(() => {
    migrateLegacyStorage();
  }, []);
  return null;
}
