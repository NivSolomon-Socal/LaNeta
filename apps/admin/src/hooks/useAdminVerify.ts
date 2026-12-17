"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import { isAccessDenied } from "@/lib/http-errors";

/**
 * Whether the signed-in user may use the admin, asked of the API (GET /api/admin/stats).
 * - verified: the API answered.
 * - denied: the API refused (401/403), or there is no session token.
 * - error: no usable answer (API down, network, CORS, 429, 5xx); `retry` asks again.
 */
export type AdminVerifyStatus = "loading" | "verified" | "denied" | "error";

export function useAdminVerify() {
  const { getToken } = useAuth();
  const [status, setStatus] = useState<AdminVerifyStatus>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function verify() {
      try {
        const token = await getToken();
        if (!token) {
          if (!cancelled) setStatus("denied");
          return;
        }
        await adminApi.getStats(token);
        if (!cancelled) setStatus("verified");
      } catch (err) {
        if (!cancelled) setStatus(isAccessDenied(err) ? "denied" : "error");
      }
    }

    verify();
    return () => {
      cancelled = true;
    };
  }, [getToken, attempt]);

  const retry = useCallback(() => {
    setStatus("loading");
    setAttempt((n) => n + 1);
  }, []);

  return { status, retry };
}
