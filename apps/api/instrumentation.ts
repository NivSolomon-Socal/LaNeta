import * as Sentry from "@sentry/nextjs";

/** Runs once per server start. The api only runs on Node (no edge routes). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./sentry.server.config");
}

/** Reports any error a route throws without catching (Next.js calls this, then answers 500). */
export const onRequestError = Sentry.captureRequestError;
