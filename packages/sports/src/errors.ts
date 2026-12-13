/** Details about a failed upstream call. For logs only: never sent to API callers. */
export interface SportsErrorDetails {
  /** Which upstream failed (e.g. a vendor's feed), when the provider says so. */
  source?: string | null;
  /** The upstream's own HTTP status. */
  upstreamStatus?: number | null;
  /** The upstream's own error message (may name a vendor). */
  upstreamMessage?: string | null;
  /** Seconds the caller should wait before retrying (sent as Retry-After). */
  retryAfter?: number | null;
}

/**
 * A failed sports call. `status` and `message` are what our API answers with;
 * the message is always ours, never the upstream's, so no vendor name or
 * upstream detail reaches API callers.
 */
export class SportsError extends Error {
  readonly source: string | null;
  readonly upstreamStatus: number | null;
  readonly upstreamMessage: string | null;
  readonly retryAfter: number | null;

  constructor(
    readonly status: number,
    message: string,
    details: SportsErrorDetails = {},
  ) {
    super(message);
    this.name = "SportsError";
    this.source = details.source ?? null;
    this.upstreamStatus = details.upstreamStatus ?? null;
    this.upstreamMessage = details.upstreamMessage ?? null;
    this.retryAfter = details.retryAfter ?? null;
  }
}
