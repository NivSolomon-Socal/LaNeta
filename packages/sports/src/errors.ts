/** A failed sports call. `status` is what our API should answer with. */
export class SportsError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Which upstream failed (e.g. a vendor's feed), when the provider says so. */
    readonly source: string | null = null,
    /** The upstream's own HTTP status (for logs). */
    readonly upstreamStatus: number | null = null,
  ) {
    super(message);
    this.name = "SportsError";
  }
}
