import { Resend } from "resend";
import { requireEnv } from "./config";

/** One email to send. `scheduledAt` makes Resend hold it and deliver it later. */
export interface OutgoingEmail {
  from: string;
  to: string | string[];
  subject: string;
  html: string;
  replyTo?: string;
  tags?: { name: string; value: string }[];
  headers?: Record<string, string>;
  scheduledAt?: Date;
}

/** `retryable`: a later attempt may succeed (network, timeout, Resend 5xx or rate limit). Absent means no. */
export type SendResult = { ok: true; id: string } | { ok: false; error: string; retryable?: boolean };

export interface SendOptions {
  idempotencyKey?: string;
  /** Aborts the request (used for the per-attempt timeout). */
  signal?: AbortSignal;
}

/** Sends email. The real one is Resend; tests pass a fake. */
export interface EmailSender {
  send(email: OutgoingEmail, options?: SendOptions): Promise<SendResult>;
}

// 4xx errors a retry can fix. Quota errors are 429 too, but last until the day or month ends.
const RETRYABLE_4XX = new Set(["rate_limit_exceeded", "concurrent_idempotent_requests"]);

/**
 * Whether a Resend error is worth retrying: no status (Resend reports a network
 * failure or an aborted request this way), 5xx, or one of RETRYABLE_4XX.
 */
export function isRetryableResendError(error: { name?: string; statusCode?: number | null }): boolean {
  if (error.statusCode == null || error.statusCode >= 500) return true;
  return error.name !== undefined && RETRYABLE_4XX.has(error.name);
}

class ResendSender implements EmailSender {
  constructor(private readonly client: Resend) {}

  async send(email: OutgoingEmail, options: SendOptions = {}): Promise<SendResult> {
    const { scheduledAt, ...rest } = email;
    const { data, error } = await this.client.emails.send(
      { ...rest, ...(scheduledAt && { scheduledAt: scheduledAt.toISOString() }) },
      options,
    );
    if (error) return { ok: false, error: error.message, retryable: isRetryableResendError(error) };
    if (!data) return { ok: false, error: "Resend returned no data", retryable: true };
    return { ok: true, id: data.id };
  }
}

let defaultSender: EmailSender | undefined;

/** The Resend sender, created on first use. Throws EmailConfigError if RESEND_API_KEY is missing. */
export function resendSender(): EmailSender {
  defaultSender ??= new ResendSender(new Resend(requireEnv("RESEND_API_KEY")));
  return defaultSender;
}
