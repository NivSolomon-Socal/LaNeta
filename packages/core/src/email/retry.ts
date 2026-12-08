import type { EmailSender, OutgoingEmail, SendResult } from "./sender";

// Sending with a time limit per attempt, and retries for the failures that a
// later attempt can fix (network, timeout, Resend 5xx or rate limit).

export interface RetryOptions {
  /** Total attempts, the first one included. Default 3. */
  attempts?: number;
  /** Each attempt is aborted after this long. Default 5000. */
  attemptTimeoutMs?: number;
  /** Wait before retry n (index n - 1); the last value repeats. ±20% jitter. Default [1000, 3000]. */
  backoffMs?: number[];
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_RETRY: Required<Omit<RetryOptions, "sleep">> = {
  attempts: 3,
  attemptTimeoutMs: 5_000,
  backoffMs: [1_000, 3_000],
};

export type RetriedSendResult = SendResult & { attempts: number };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * One attempt with a time limit. A thrown error or a timeout is returned as a
 * retryable failure, never thrown. The timeout aborts the request (signal) and
 * also stops waiting, in case the sender ignores the signal.
 */
export async function sendOnce(
  sender: EmailSender,
  email: OutgoingEmail,
  options: { idempotencyKey?: string; timeoutMs?: number } = {},
): Promise<SendResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_RETRY.attemptTimeoutMs;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<SendResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort(new Error(`timed out after ${timeoutMs}ms`));
      resolve({ ok: false, error: `timed out after ${timeoutMs}ms`, retryable: true });
    }, timeoutMs);
  });
  const sent = sender
    .send(email, { idempotencyKey: options.idempotencyKey, signal: controller.signal })
    .catch((error: unknown): SendResult => ({ ok: false, error: message(error), retryable: true }));
  try {
    return await Promise.race([sent, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends with sendOnce, retrying retryable failures with backoff. Every attempt
 * sends the same email with the same idempotency key: Resend rejects a reused key
 * with a different payload, and the key keeps an attempt that timed out but did go
 * through from being delivered twice.
 */
export async function sendWithRetry(
  sender: EmailSender,
  email: OutgoingEmail,
  options: { idempotencyKey?: string } & RetryOptions = {},
): Promise<RetriedSendResult> {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_RETRY.attempts);
  const backoff = options.backoffMs ?? DEFAULT_RETRY.backoffMs;
  const wait = options.sleep ?? sleep;

  let result: SendResult = { ok: false, error: "not sent" };
  for (let attempt = 1; attempt <= attempts; attempt++) {
    result = await sendOnce(sender, email, { idempotencyKey: options.idempotencyKey, timeoutMs: options.attemptTimeoutMs });
    if (result.ok || !result.retryable || attempt === attempts) return { ...result, attempts: attempt };

    const base = backoff[Math.min(attempt - 1, backoff.length - 1)] ?? 0;
    const delay = Math.round(base * (0.8 + Math.random() * 0.4));
    console.warn(`[email] attempt ${attempt}/${attempts} failed (${result.error}); retrying in ${delay}ms`);
    await wait(delay);
  }
  return { ...result, attempts }; // unreachable: the loop returns on its last attempt
}

/** Resolves with `fallback` after `ms` if `promise` hasn't settled. The promise keeps running. */
export function waitAtMost<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
