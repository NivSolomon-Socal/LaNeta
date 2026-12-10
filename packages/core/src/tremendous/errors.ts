/** An error with the HTTP status the API layer should answer with (same codes as laneta-server). */
export class TremendousError extends Error {
  readonly statusCode: number;
  /** The Tremendous response body, when the error came from their API. */
  readonly details?: unknown;

  constructor(message: string, statusCode: number, details?: unknown) {
    super(message);
    this.name = "TremendousError";
    this.statusCode = statusCode;
    this.details = details;
  }
}
