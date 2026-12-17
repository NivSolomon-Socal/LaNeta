'use client';

import { useEffect } from 'react';
import { useQueryParams } from '@/hooks/useQueryParams';
import { captureRef, landingParams } from '@/lib/capture-params';

/**
 * Mounted in the root layout: any landing page stores var1/var2/area (useQueryParams, first click
 * wins) and the referral code `ref` (with a timestamp), including those carried in Clerk's
 * `redirect_url` when a signed-out visit was sent to sign-in. `ref` is never added to outbound URLs.
 */
export function QueryParamCapture() {
  useQueryParams();
  useEffect(() => {
    captureRef(landingParams(window.location.search, window.location.origin), localStorage);
  }, []);
  return null;
}
