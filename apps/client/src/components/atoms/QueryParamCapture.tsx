'use client';

import { useQueryParams } from '@/hooks/useQueryParams';

export function QueryParamCapture() {
  useQueryParams();
  return null;
}
