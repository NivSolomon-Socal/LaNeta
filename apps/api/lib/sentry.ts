import { captureConsoleIntegration, type ErrorEvent, type NodeOptions } from "@sentry/nextjs";

const SECRET_HEADERS = new Set(["authorization", "cookie", "x-api-key", "svix-signature", "set-cookie"]);

/**
 * Sentry settings for apps/api. Replaces laneta-server's SMTP error emails
 * (utils/errorEmail.js) and its PostHog captureException.
 *
 * - Off unless SENTRY_DSN is set, so local dev and tests send nothing.
 * - Errors only: no performance tracing (tracesSampleRate unset).
 * - console.error calls become events (captureConsoleIntegration), so every
 *   route's existing catch-and-log is reported without changing the route.
 * - No PII: request bodies, query strings, cookies and auth headers are
 *   dropped; the user is sent by id only.
 */
export function sentryOptions(env: NodeJS.ProcessEnv = process.env): NodeOptions | null {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return null;
  return {
    dsn,
    environment: env.SENTRY_ENVIRONMENT || env.RAILWAY_ENVIRONMENT_NAME || env.NODE_ENV,
    release: env.SENTRY_RELEASE || env.RAILWAY_GIT_COMMIT_SHA || undefined,
    // No automatic user info, cookies, bodies or query strings (an unsubscribe link carries a token);
    // request headers minus secrets. scrubEvent below is the second line of defence.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      httpHeaders: { request: { deny: [...SECRET_HEADERS] }, response: false },
    },
    integrations: [captureConsoleIntegration({ levels: ["error"] })],
    beforeSend: scrubEvent,
  };
}

/** Removes what must never leave the server: bodies, cookies, secrets, and any user field but the id. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;
    if (event.request.headers) {
      event.request.headers = Object.fromEntries(
        Object.entries(event.request.headers).filter(([name]) => !SECRET_HEADERS.has(name.toLowerCase())),
      );
    }
  }
  if (event.user) event.user = event.user.id === undefined ? {} : { id: event.user.id };
  return event;
}
