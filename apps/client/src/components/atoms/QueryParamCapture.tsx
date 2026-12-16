'use client';

import { useEffect } from 'react';
import { useQueryParams } from '@/hooks/useQueryParams';
import { captureParams } from '@/lib/capture-params';

/**
 * Mounted in the root layout: any landing page stores var1/var2/area (useQueryParams) and the
 * referral code `ref` (with a timestamp). `ref` is never added to outbound URLs.
 */
export function QueryParamCapture() {
  useQueryParams();
  useEffect(() => {
    captureParams(new URLSearchParams(window.location.search), localStorage);
  }, []);
  return null;
}
