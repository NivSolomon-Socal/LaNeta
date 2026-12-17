"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";

/**
 * Verify the current user has admin access by calling the server.
 * Returns { verified, loading } — if the server returns 403, verified is false.
 */
export function useAdminVerify() {
  const { getToken } = useAuth();
  const [state, setState] = useState<{ verified: boolean; loading: boolean }>({
    verified: false,
    loading: true,
  });

  useEffect(() => {
    let cancelled = false;

    async function verify() {
      try {
        const token = await getToken();
        if (!token) {
          if (!cancelled) setState({ verified: false, loading: false });
          return;
        }
        await adminApi.getStats(token);
        if (!cancelled) setState({ verified: true, loading: false });
      } catch (err: any) {
        if (!cancelled) setState({ verified: false, loading: false });
      }
    }

    verify();
    return () => { cancelled = true; };
  }, [getToken]);

  return state;
}
