/**
 * Error reporting for shared code. Core never imports Sentry: it reports here,
 * and each app decides where reports go.
 *
 * The default reporter writes to console.error. In apps/api, Sentry's console
 * integration turns that into a Sentry event, so core needs no setup there.
 * Apps without that integration (the future worker or Telegram bot) can call
 * setErrorReporter at startup.
 */

export interface ErrorContext {
  /** Where it happened, e.g. "user/me" or "email/welcome". Used as the log prefix and a Sentry tag. */
  where: string;
  /** Anything else worth seeing next to the error. Never put emails, tokens or request bodies here. */
  [key: string]: unknown;
}

export type ErrorReporter = (error: unknown, context: ErrorContext) => void;

const consoleReporter: ErrorReporter = (error, { where, ...extra }) => {
  if (Object.keys(extra).length > 0) console.error(`[${where}]`, error, extra);
  else console.error(`[${where}]`, error);
};

let reporter: ErrorReporter = consoleReporter;

/** Replaces the reporter; pass null to go back to the console. */
export function setErrorReporter(next: ErrorReporter | null): void {
  reporter = next ?? consoleReporter;
}

/** Reports an unexpected error. Never throws: a broken reporter falls back to the console. */
export function reportError(error: unknown, context: ErrorContext): void {
  try {
    reporter(error, context);
  } catch (reporterError) {
    consoleReporter(error, context);
    consoleReporter(reporterError, { where: "errors/reporter" });
  }
}
