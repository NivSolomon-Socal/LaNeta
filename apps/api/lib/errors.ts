import * as Sentry from "@sentry/nextjs";
import { unstable_rethrow } from "next/navigation";
import { reportError as coreReportError, type ErrorContext } from "@laneta/core/errors";
import { jsonError } from "./http";

export interface RouteErrorContext extends ErrorContext {
  method?: string;
  /** Our User id (never the email). */
  userId?: string;
}

/**
 * Reports an unexpected error with route context. Logs once through core's
 * reporter (console.error); inside this scope, Sentry's console integration
 * turns that log into one event carrying the tags and user id below.
 */
export function reportError(error: unknown, { method, userId, ...context }: RouteErrorContext): void {
  Sentry.withScope((scope) => {
    scope.setTag("where", context.where);
    if (method) scope.setTag("method", method);
    if (userId) scope.setUser({ id: userId });
    // Console arguments that aren't plain text are scrubbed before sending (lib/sentry.ts), so the
    // context goes in explicitly. Callers keep it free of emails, tokens and bodies (ErrorContext).
    const { where: _where, ...details } = context;
    if (Object.keys(details).length > 0) scope.setContext("details", details);
    coreReportError(error, context);
  });
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/**
 * Catches anything the handler throws, reports it, and answers
 * 500 { success: false, error: "Internal server error" }. The error's own
 * message never reaches the client (laneta-server sent err.message back).
 * Expected failures stay in the route, with their own status and message.
 *
 * `where` is a fixed name (e.g. "health"), never the request path: a path can
 * hold ids, which would end up in Sentry as one tag value per id.
 * Next.js's own control-flow errors (redirect(), notFound(), dynamic-usage
 * bailouts) are rethrown untouched, not reported as 500s.
 */
export function withErrors<C>(handler: Handler<C>, where: string): Handler<C> {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx);
    } catch (error) {
      unstable_rethrow(error);
      reportError(error, { where, method: req.method });
      return jsonError(500, "Internal server error");
    }
  };
}
