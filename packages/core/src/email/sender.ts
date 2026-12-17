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

/**
 * `retryable`: a later attempt may succeed (network, timeout, Resend 5xx or rate limit). Absent means no.
 * `statusCode`: Resend's HTTP status when it answered with an error (the email queue pauses on 429).
 * `retryAfterMs`: Resend's `retry-after` header in ms, when it sent a valid one (it does on a 429).
 */
export type SendFailure = { ok: false; error: string; retryable?: boolean; statusCode?: number; retryAfterMs?: number };
export type SendResult = { ok: true; id: string } | SendFailure;

/** One Resend id per email, in the order sent (null if Resend's answer had no id for it). */
export type BatchSendResult = { ok: true; ids: (string | null)[] } | SendFailure;

export interface SendOptions {
  idempotencyKey?: string;
  /** Aborts the request (used for the per-attempt timeout). */
  signal?: AbortSignal;
}

/** Sends email. The real one is Resend; tests pass a fake. */
export interface EmailSender {
  send(email: OutgoingEmail, options?: SendOptions): Promise<SendResult>;
  /**
   * Several emails in one API call (Resend's batch API: max 100, no `scheduledAt`).
   * Optional: without it the email queue sends a batch one email at a time.
   */
  sendBatch?(emails: OutgoingEmail[], options?: SendOptions): Promise<BatchSendResult>;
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
    const { data, error, headers } = await this.client.emails.send(
      { ...rest, ...(scheduledAt && { scheduledAt: scheduledAt.toISOString() }) },
      options,
    );
    if (error) return resendFailure(error, headers);
    if (!data) return { ok: false, error: "Resend returned no data", retryable: true };
    return { ok: true, id: data.id };
  }

  async sendBatch(emails: OutgoingEmail[], options: SendOptions = {}): Promise<BatchSendResult> {
    const payload = emails.map(({ scheduledAt: _scheduledAt, ...rest }) => rest);
    const { data, error, headers } = await this.client.batch.send(payload, options);
    if (error) return resendFailure(error, headers);
    if (!data) return { ok: false, error: "Resend returned no data", retryable: true };
    const sent: { id?: string }[] = Array.isArray(data.data) ? data.data : [];
    return { ok: true, ids: emails.map((_, i) => sent[i]?.id ?? null) };
  }
}

/**
 * Resend's `retry-after` header (whole seconds to wait, sent on a 429) in ms; undefined when
 * the header is missing or isn't a number of seconds. https://resend.com/docs/api-reference/rate-limit
 */
export function retryAfterMsFrom(headers: Record<string, string> | null | undefined): number | undefined {
  const raw = headers?.["retry-after"]?.trim();
  if (!raw || !/^\d+(\.\d+)?$/.test(raw)) return undefined;
  return Math.round(Number(raw) * 1_000);
}

export function resendFailure(
  error: { message: string; name?: string; statusCode?: number | null },
  headers?: Record<string, string> | null,
): SendFailure {
  const retryAfterMs = retryAfterMsFrom(headers);
  return {
    ok: false,
    error: error.message || "Resend API error",
    retryable: isRetryableResendError(error),
    ...(error.statusCode != null && { statusCode: error.statusCode }),
    ...(retryAfterMs !== undefined && { retryAfterMs }),
  };
}

let defaultSender: EmailSender | undefined;

/** The Resend sender, created on first use. Throws EmailConfigError if RESEND_API_KEY is missing. */
export function resendSender(): EmailSender {
  defaultSender ??= new ResendSender(new Resend(requireEnv("RESEND_API_KEY")));
  return defaultSender;
}
