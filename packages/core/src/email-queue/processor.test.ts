import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { UnrecoverableError } from "bullmq";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BatchSendResult, EmailSender, OutgoingEmail, SendResult } from "../email/sender";
import { EmailSendError } from "../email/service";
import { createUserFromClerk } from "../users";
import type { EmailJobItem } from "./jobs";
import {
  buildBatchIdempotencyKey,
  DEFAULT_RATE_LIMIT_PAUSE_MS,
  EmailRateLimitedError,
  FALLBACK_RATE_LIMIT_TRIES,
  processEmailJob,
  rateLimitPauseMs,
  type CampaignResult,
} from "./processor";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];

type Answer<T> = (email: OutgoingEmail) => T | Promise<T>;

/** Records every call; answers success unless told otherwise. */
function fakeSender(opts: { send?: Answer<SendResult>; sendBatch?: ((emails: OutgoingEmail[]) => BatchSendResult | Promise<BatchSendResult>) | null } = {}) {
  const sends: { email: OutgoingEmail; idempotencyKey?: string }[] = [];
  const batches: { emails: OutgoingEmail[]; idempotencyKey?: string }[] = [];
  const sender: EmailSender = {
    async send(email, options) {
      sends.push({ email, idempotencyKey: options?.idempotencyKey });
      return opts.send ? opts.send(email) : { ok: true, id: `re_${randomUUID()}` };
    },
  };
  if (opts.sendBatch !== null) {
    sender.sendBatch = async (emails, options) => {
      batches.push({ emails, idempotencyKey: options?.idempotencyKey });
      return opts.sendBatch ? opts.sendBatch(emails) : { ok: true, ids: emails.map(() => `re_${randomUUID()}`) };
    };
  }
  return { sender, sends, batches };
}

/** A user plus `count` queued EmailLog rows, as a caller would create them before enqueueing. */
async function queuedEmails(count: number, extra: Partial<EmailJobItem> = {}): Promise<EmailJobItem[]> {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  const { user } = await createUserFromClerk({ clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "https://img.example/a.png", signupMethod: "google" }, db);
  const items: EmailJobItem[] = [];
  for (let i = 0; i < count; i++) {
    const log = await db.emailLog.create({ data: { userId: user.id, subject: `Subject ${i}`, status: "queued" }, select: { id: true } });
    items.push({
      emailLogId: log.id,
      to: `${i}-${user.email}`,
      subject: `Subject ${i}`,
      html: `<p>${i}</p>`,
      headers: { "X-Entity-Ref-ID": log.id },
      tags: [{ name: "category", value: "odds_movement" }],
      ...extra,
    });
  }
  return items;
}

const logOf = (id: string) => db.emailLog.findUniqueOrThrow({ where: { id } });

beforeEach(() => {
  vi.stubEnv("EMAIL_FROM", "");
  vi.stubEnv("EMAIL_REPLY_TO", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("single email job", () => {
  it("sends with from/replyTo from the config and key email:<emailLogId>, and marks the EmailLog sent", async () => {
    const [item] = await queuedEmails(1);
    const { sender, sends } = fakeSender({ send: () => ({ ok: true, id: "re_single" }) });

    const result = await processEmailJob(item!, { db, sender });

    expect(result).toEqual({ kind: "single", resendId: "re_single" });
    expect(sends).toHaveLength(1);
    expect(sends[0]!.idempotencyKey).toBe(`email:${item!.emailLogId}`);
    expect(sends[0]!.email).toEqual({
      from: "LA NETA <notifications@lanetamailer.com>",
      replyTo: "notifications@lanetamailer.com",
      to: item!.to,
      subject: item!.subject,
      html: item!.html,
      tags: item!.tags,
      headers: item!.headers,
    });
    const log = await logOf(item!.emailLogId);
    expect(log).toMatchObject({ status: "sent", resendMessageId: "re_single", errorMessage: null });
    expect(log.sentAt).toBeInstanceOf(Date);
  });

  it("on a retryable error (5xx) with attempts left: throws EmailSendError and keeps the EmailLog queued, with the error", async () => {
    const [item] = await queuedEmails(1);
    const { sender } = fakeSender({ send: () => ({ ok: false, error: "Internal server error", statusCode: 500, retryable: true }) });

    const error = await processEmailJob(item!, { db, sender, finalAttempt: false }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EmailSendError);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect(await logOf(item!.emailLogId)).toMatchObject({ status: "queued", errorMessage: "Internal server error", sentAt: null });
  });

  it("on the last attempt the same error marks the EmailLog failed", async () => {
    const [item] = await queuedEmails(1);
    const { sender } = fakeSender({ send: () => ({ ok: false, error: "Internal server error", statusCode: 500, retryable: true }) });

    await expect(processEmailJob(item!, { db, sender, finalAttempt: true })).rejects.toBeInstanceOf(EmailSendError);
    expect(await logOf(item!.emailLogId)).toMatchObject({ status: "failed", errorMessage: "Internal server error" });
  });

  it("throws UnrecoverableError (no retry) and marks failed, even with attempts left, when the error isn't retryable (4xx)", async () => {
    const [item] = await queuedEmails(1);
    const { sender } = fakeSender({ send: () => ({ ok: false, error: "Invalid `to` field", statusCode: 422, retryable: false }) });

    await expect(processEmailJob(item!, { db, sender, finalAttempt: false })).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await logOf(item!.emailLogId)).toMatchObject({ status: "failed", errorMessage: "Invalid `to` field" });
  });

  it("throws EmailRateLimitedError on a 429 rate limit, keeping the EmailLog queued even on the last attempt", async () => {
    const [item] = await queuedEmails(1);
    const { sender } = fakeSender({ send: () => ({ ok: false, error: "Too many requests", statusCode: 429, retryable: true, retryAfterMs: 2_000 }) });

    const error = await processEmailJob(item!, { db, sender, finalAttempt: true }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailRateLimitedError);
    expect((error as EmailRateLimitedError).retryAfterMs).toBe(2_000); // Resend's retry-after
    expect(await logOf(item!.emailLogId)).toMatchObject({ status: "queued", errorMessage: "Too many requests" });
  });

  it("a 429 quota error is not a rate limit: it fails the email for good", async () => {
    const [item] = await queuedEmails(1);
    const { sender } = fakeSender({ send: () => ({ ok: false, error: "Daily quota exceeded", statusCode: 429, retryable: false }) });

    await expect(processEmailJob(item!, { db, sender, finalAttempt: false })).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await logOf(item!.emailLogId)).status).toBe("failed");
  });

  it("records a thrown error (network down) and rethrows it for a retry", async () => {
    const [item] = await queuedEmails(1);
    const { sender } = fakeSender({
      send: () => {
        throw new Error("fetch failed");
      },
    });

    await expect(processEmailJob(item!, { db, sender, finalAttempt: false })).rejects.toThrow("fetch failed");
    expect(await logOf(item!.emailLogId)).toMatchObject({ status: "queued", errorMessage: "fetch failed" });
    await expect(processEmailJob(item!, { db, sender })).rejects.toThrow("fetch failed");
    expect(await logOf(item!.emailLogId)).toMatchObject({ status: "failed", errorMessage: "fetch failed" });
  });

  it("a later successful attempt marks the row sent and clears the error", async () => {
    const [item] = await queuedEmails(1);
    let calls = 0;
    const { sender, sends } = fakeSender({
      send: () => (++calls === 1 ? { ok: false, error: "Bad gateway", statusCode: 502, retryable: true } : { ok: true, id: "re_retry" }),
    });

    await expect(processEmailJob(item!, { db, sender, finalAttempt: false })).rejects.toThrow("Bad gateway");
    await processEmailJob(item!, { db, sender });

    expect(sends.map((s) => s.idempotencyKey)).toEqual([`email:${item!.emailLogId}`, `email:${item!.emailLogId}`]);
    expect(await logOf(item!.emailLogId)).toMatchObject({ status: "sent", resendMessageId: "re_retry", errorMessage: null });
  });

  it("reports campaign emails to the campaign hook, and a failing hook doesn't fail the send", async () => {
    const [item] = await queuedEmails(1, { campaignId: "campaign_1" });
    const results: CampaignResult[] = [];
    const onCampaignResult = vi.fn(async (r: CampaignResult) => {
      results.push(r);
      throw new Error("counter down");
    });

    await processEmailJob(item!, { db, sender: fakeSender().sender, onCampaignResult });

    expect(results).toEqual([{ emailLogId: item!.emailLogId, campaignId: "campaign_1", status: "sent", errorMessage: null }]);
    expect((await logOf(item!.emailLogId)).status).toBe("sent");
  });

  it("reports a campaign email's failure once, on the last attempt only", async () => {
    const [item] = await queuedEmails(1, { campaignId: "campaign_1" });
    const onCampaignResult = vi.fn(async (_: CampaignResult) => {});
    const { sender } = fakeSender({ send: () => ({ ok: false, error: "Bad gateway", statusCode: 502, retryable: true }) });

    await processEmailJob(item!, { db, sender, onCampaignResult, finalAttempt: false }).catch(() => {});
    expect(onCampaignResult).not.toHaveBeenCalled();
    await processEmailJob(item!, { db, sender, onCampaignResult, finalAttempt: true }).catch(() => {});
    expect(onCampaignResult).toHaveBeenCalledExactlyOnceWith({ emailLogId: item!.emailLogId, campaignId: "campaign_1", status: "failed", errorMessage: "Bad gateway" });
  });

  it("keeps a status the Resend webhook recorded first, filling in only the id and send time", async () => {
    const [item] = await queuedEmails(1);
    await db.emailLog.update({ where: { id: item!.emailLogId }, data: { status: "delivered" } });

    await processEmailJob(item!, { db, sender: fakeSender({ send: () => ({ ok: true, id: "re_late" }) }).sender });

    const log = await logOf(item!.emailLogId);
    expect(log).toMatchObject({ status: "delivered", resendMessageId: "re_late" });
    expect(log.sentAt).toBeInstanceOf(Date);
  });

  it("never moves a webhook's status back to failed", async () => {
    const [item] = await queuedEmails(1);
    await db.emailLog.update({ where: { id: item!.emailLogId }, data: { status: "delivered", resendMessageId: "re_first" } });
    const { sender } = fakeSender({ send: () => ({ ok: false, error: "Gateway timeout", statusCode: 504, retryable: true }) });

    await expect(processEmailJob(item!, { db, sender })).rejects.toBeInstanceOf(EmailSendError);
    expect(await logOf(item!.emailLogId)).toMatchObject({ status: "delivered", resendMessageId: "re_first", errorMessage: null });
  });
});

describe("batch email job", () => {
  it("sends one batch call with a key built from the sorted EmailLog ids and marks every row sent", async () => {
    const items = await queuedEmails(3);
    const { sender, sends, batches } = fakeSender({ sendBatch: () => ({ ok: true, ids: ["re_a", "re_b", null] }) });

    const result = await processEmailJob({ batch: items }, { db, sender });

    expect(result).toEqual({ kind: "batch", fallback: false, total: 3, resendIds: ["re_a", "re_b", null] });
    expect(sends).toHaveLength(0);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.idempotencyKey).toBe(`batch:${items.map((i) => i.emailLogId).sort().join(",")}`);
    expect(batches[0]!.emails.map((e) => e.to)).toEqual(items.map((i) => i.to));
    expect(batches[0]!.emails[0]!.from).toBe("LA NETA <notifications@lanetamailer.com>");

    const logs = await Promise.all(items.map((i) => logOf(i.emailLogId)));
    expect(logs.map((l) => [l.status, l.resendMessageId])).toEqual([
      ["sent", "re_a"],
      ["sent", "re_b"],
      ["sent", null],
    ]);
  });

  it("falls back to one send per email (key email:<id>) when the batch call fails, marking each sent or failed", async () => {
    const items = await queuedEmails(3);
    const { sender, sends } = fakeSender({
      sendBatch: () => ({ ok: false, error: "Batch validation failed", statusCode: 422, retryable: false }),
      send: (email) => (email.to === items[1]!.to ? { ok: false, error: "Invalid recipient", statusCode: 422, retryable: false } : { ok: true, id: `re_${String(email.to)}` }),
    });

    const result = await processEmailJob({ batch: items }, { db, sender });

    expect(result).toEqual({ kind: "batch", fallback: true, total: 3, sentCount: 2 });
    expect(sends.map((s) => s.idempotencyKey)).toEqual(items.map((i) => `email:${i.emailLogId}`));
    const logs = await Promise.all(items.map((i) => logOf(i.emailLogId)));
    expect(logs.map((l) => [l.status, l.errorMessage])).toEqual([
      ["sent", null],
      ["failed", "Invalid recipient"],
      ["sent", null],
    ]);
  });

  it("rethrows when the batch call throws, keeping the rows queued (with the error) while attempts are left, and never sends one by one", async () => {
    const items = await queuedEmails(2);
    const { sender, sends } = fakeSender({
      sendBatch: () => {
        throw new Error("socket hang up");
      },
    });

    await expect(processEmailJob({ batch: items }, { db, sender, finalAttempt: false })).rejects.toThrow("socket hang up");
    expect(sends).toHaveLength(0);
    for (const item of items) expect(await logOf(item.emailLogId)).toMatchObject({ status: "queued", errorMessage: "socket hang up" });
  });

  it("marks the rows failed when a thrown batch is on its last attempt", async () => {
    const items = await queuedEmails(2);
    const { sender } = fakeSender({
      sendBatch: () => {
        throw new Error("timeout");
      },
    });

    await expect(processEmailJob({ batch: items }, { db, sender, finalAttempt: true })).rejects.toThrow("timeout");
    for (const item of items) expect(await logOf(item.emailLogId)).toMatchObject({ status: "failed", errorMessage: "timeout" });
  });

  it("throws EmailSendError on a retryable batch answer (5xx) instead of falling back, retrying with the same key", async () => {
    const items = await queuedEmails(2);
    const { sender, sends, batches } = fakeSender({ sendBatch: () => ({ ok: false, error: "Service unavailable", statusCode: 503, retryable: true }) });

    await expect(processEmailJob({ batch: items }, { db, sender, finalAttempt: false })).rejects.toBeInstanceOf(EmailSendError);
    await expect(processEmailJob({ batch: items }, { db, sender, finalAttempt: true })).rejects.toBeInstanceOf(EmailSendError);
    expect(sends).toHaveLength(0);
    expect(batches[0]!.idempotencyKey).toBe(batches[1]!.idempotencyKey);
    for (const item of items) expect(await logOf(item.emailLogId)).toMatchObject({ status: "failed", errorMessage: "Service unavailable" });
  });

  it("still records a thrown individual send as failed in the one-by-one fallback", async () => {
    const items = await queuedEmails(2);
    const { sender } = fakeSender({
      sendBatch: () => ({ ok: false, error: "Batch validation failed", statusCode: 422, retryable: false }),
      send: (email) => {
        if (email.to === items[0]!.to) throw new Error("timeout");
        return { ok: true, id: "re_ok" };
      },
    });

    const result = await processEmailJob({ batch: items }, { db, sender });

    expect(result).toEqual({ kind: "batch", fallback: true, total: 2, sentCount: 1 });
    expect(await logOf(items[0]!.emailLogId)).toMatchObject({ status: "failed", errorMessage: "timeout" });
    expect(await logOf(items[1]!.emailLogId)).toMatchObject({ status: "sent", resendMessageId: "re_ok" });
  });

  it("throws EmailRateLimitedError on a 429 batch answer instead of falling back", async () => {
    const items = await queuedEmails(2);
    const { sender, sends } = fakeSender({ sendBatch: () => ({ ok: false, error: "Too many requests", statusCode: 429, retryable: true }) });

    await expect(processEmailJob({ batch: items }, { db, sender })).rejects.toBeInstanceOf(EmailRateLimitedError);
    expect(sends).toHaveLength(0);
    expect((await logOf(items[0]!.emailLogId)).status).toBe("queued");
  });

  it("fallback: a rate-limited email waits Resend's retry-after and is sent on the next try", async () => {
    const items = await queuedEmails(2);
    let throttled = 0;
    const { sender, sends } = fakeSender({
      sendBatch: () => ({ ok: false, error: "Invalid `to` field", statusCode: 422, retryable: false }),
      send: (email) => {
        if (email.subject === items[0]!.subject && throttled++ < 2) return { ok: false, error: "Too many requests", statusCode: 429, retryable: true, retryAfterMs: 3_000 };
        return { ok: true, id: "re_ok" };
      },
    });
    const waits: number[] = [];

    const result = await processEmailJob({ batch: items }, { db, sender, sleep: async (ms) => void waits.push(ms) });

    expect(result).toEqual({ kind: "batch", fallback: true, total: 2, sentCount: 2 });
    expect(waits).toEqual([3_000, 3_000]);
    expect(sends.filter((s) => s.idempotencyKey === `email:${items[0]!.emailLogId}`)).toHaveLength(3);
    expect(await logOf(items[0]!.emailLogId)).toMatchObject({ status: "sent", resendMessageId: "re_ok" });
  });

  it("fallback: an email still rate-limited after FALLBACK_RATE_LIMIT_TRIES fails, the rest go out", async () => {
    const items = await queuedEmails(2);
    const { sender, sends } = fakeSender({
      sendBatch: () => ({ ok: false, error: "Invalid `to` field", statusCode: 422, retryable: false }),
      send: (email) =>
        email.subject === items[0]!.subject ? { ok: false, error: "Too many requests", statusCode: 429, retryable: true } : { ok: true, id: "re_ok" },
    });
    const waits: number[] = [];

    const result = await processEmailJob({ batch: items }, { db, sender, sleep: async (ms) => void waits.push(ms) });

    expect(result).toEqual({ kind: "batch", fallback: true, total: 2, sentCount: 1 });
    expect(waits).toEqual(Array(FALLBACK_RATE_LIMIT_TRIES - 1).fill(DEFAULT_RATE_LIMIT_PAUSE_MS)); // no retry-after: 1 s
    expect(sends.filter((s) => s.idempotencyKey === `email:${items[0]!.emailLogId}`)).toHaveLength(FALLBACK_RATE_LIMIT_TRIES);
    expect(await logOf(items[0]!.emailLogId)).toMatchObject({ status: "failed", errorMessage: "Too many requests" });
    expect((await logOf(items[1]!.emailLogId)).status).toBe("sent");
  });

  it("fallback: a quota 429 isn't retried", async () => {
    const items = await queuedEmails(1);
    const { sender, sends } = fakeSender({
      sendBatch: () => ({ ok: false, error: "Invalid `to` field", statusCode: 422, retryable: false }),
      send: () => ({ ok: false, error: "Daily quota exceeded", statusCode: 429, retryable: false }),
    });
    const waits: number[] = [];

    await processEmailJob({ batch: items }, { db, sender, sleep: async (ms) => void waits.push(ms) });

    expect(waits).toEqual([]);
    expect(sends).toHaveLength(1);
    expect((await logOf(items[0]!.emailLogId)).status).toBe("failed");
  });

  it("sends one by one when the sender has no batch API", async () => {
    const items = await queuedEmails(2);
    const { sender, sends } = fakeSender({ sendBatch: null });

    const result = await processEmailJob({ batch: items }, { db, sender });

    expect(result).toMatchObject({ kind: "batch", fallback: true, sentCount: 2 });
    expect(sends).toHaveLength(2);
  });
});

describe("helpers", () => {
  it("rateLimitPauseMs: Resend's retry-after, else 1 s, kept within 1–60 s", () => {
    expect(rateLimitPauseMs({ retryAfterMs: 2_000 })).toBe(2_000);
    expect(rateLimitPauseMs({})).toBe(1_000);
    expect(rateLimitPauseMs({ retryAfterMs: 0 })).toBe(1_000);
    expect(rateLimitPauseMs({ retryAfterMs: 3_600_000 })).toBe(60_000);
    expect(new EmailRateLimitedError("x").retryAfterMs).toBe(1_000);
  });

  it("hashes batch keys longer than 256 characters", () => {
    expect(buildBatchIdempotencyKey(["b", "a"])).toBe("batch:a,b");
    const long = buildBatchIdempotencyKey(Array.from({ length: 20 }, () => randomUUID()));
    expect(long).toMatch(/^batch:[0-9a-f]{64}$/);
  });
});
