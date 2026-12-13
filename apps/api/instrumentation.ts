/**
 * Best-effort flush of queued PostHog events when the server is stopped (Railway sends
 * SIGTERM on deploy). Next.js has its own SIGTERM handler that exits the process, so this
 * can be cut short; what protects events is the 1 s flush interval in @laneta/analytics.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getAnalytics } = await import("@laneta/analytics");
  const stop = () => void getAnalytics().shutdown();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
