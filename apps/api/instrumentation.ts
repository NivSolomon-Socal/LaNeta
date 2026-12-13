import type { Instrumentation } from "next";

/** Flush queued PostHog events when the server is stopped (Railway sends SIGTERM on deploy). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getAnalytics } = await import("@laneta/analytics");
  const stop = () => void getAnalytics().shutdown();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

/** Unhandled errors in route handlers (laneta-server: errorHandler's posthog.captureException). */
export const onRequestError: Instrumentation.onRequestError = async (error, request) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getAnalytics } = await import("@laneta/analytics");
  getAnalytics().captureException(error, undefined, { path: request.path, method: request.method });
};
