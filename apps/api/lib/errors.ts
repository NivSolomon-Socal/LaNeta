import * as Sentry from "@sentry/nextjs";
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
    coreReportError(error, context);
  });
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** Who the request is for, filled in by the handler once it knows (e.g. the auth wrappers). */
export interface ReportScope {
  /** Our User id (never the email). */
  userId?: string;
  /** Set only when there is no User row yet (a Clerk-signed-in "pending" user). */
  clerkId?: string;
}

/**
 * Catches anything the handler throws, reports it, and answers
 * 500 { success: false, error: "Internal server error" }. The error's own
 * message never reaches the client (laneta-server sent err.message back).
 * Expected failures stay in the route, with their own status and message.
 *
 * The handler gets a `scope` it can fill in (withAuth sets the user id), so the
 * report says who hit the error. withAuth, withRole and withApiKey already wrap
 * their routes with this; use it directly only for routes without them.
 */
export function withErrors<C>(
  handler: (req: Request, ctx: C, scope: ReportScope) => Promise<Response>,
  where?: string,
): Handler<C> {
  return async (req, ctx) => {
    const scope: ReportScope = {};
    try {
      return await handler(req, ctx, scope);
    } catch (error) {
      reportError(error, { where: where ?? new URL(req.url).pathname, method: req.method, ...scope });
      return jsonError(500, "Internal server error");
    }
  };
}
