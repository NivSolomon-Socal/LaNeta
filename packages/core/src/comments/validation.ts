import { z } from "zod";

const COMMENT_MAX_LENGTH = 500;
const REPORT_DETAILS_MAX_LENGTH = 300;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const EVENT_ID_MAX_LENGTH = 128;
/** eventName and eventLeague are display text: longer values are cut, not refused. */
const EVENT_TEXT_MAX_LENGTH = 200;

const REPORT_REASONS = ["spam", "harassment", "hate_speech", "misinformation", "other"] as const;
export type ReportReasonInput = (typeof REPORT_REASONS)[number];

// Error strings are laneta-server's, which the client shows as-is.
export const REQUIRED_ERROR = "eventId and content are required";
export const TOO_LONG_ERROR = `Comment must be ${COMMENT_MAX_LENGTH} characters or less`;
export const REASON_ERROR = "Valid reason is required";
export const CURSOR_ERROR = "Invalid cursor";
export const PARENT_ID_ERROR = "parentId must be a comment id";
const EVENT_ID_TOO_LONG_ERROR = `eventId must be ${EVENT_ID_MAX_LENGTH} characters or less`;

export interface CreateCommentInput {
  eventId: string;
  content: string;
  parentId: string | null;
  eventName: string;
  eventLeague: string;
  eventDate: Date | null;
}

export type Validation<T> = { ok: true; data: T } | { ok: false; error: string };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const optionalText = (value: unknown): string => (typeof value === "string" ? value.slice(0, EVENT_TEXT_MAX_LENGTH) : "");

/** An unparseable eventDate is stored as null, as in laneta-server. */
function parseEventDate(value: unknown): Date | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * POST /api/comments body. Content is trimmed; the length limit applies to the
 * trimmed text. eventId is limited to 128 characters (laneta-server had no
 * limit, and a very long one failed in the database index with a 500).
 */
export function validateCreateComment(body: unknown): Validation<CreateCommentInput> {
  if (!isPlainObject(body)) return { ok: false, error: REQUIRED_ERROR };
  const { eventId, content, parentId } = body;
  if (typeof eventId !== "string" || !eventId.trim() || typeof content !== "string" || !content.trim()) {
    return { ok: false, error: REQUIRED_ERROR };
  }
  const text = content.trim();
  if (text.length > COMMENT_MAX_LENGTH) return { ok: false, error: TOO_LONG_ERROR };
  if (eventId.length > EVENT_ID_MAX_LENGTH) return { ok: false, error: EVENT_ID_TOO_LONG_ERROR };
  // Missing, null or "" means a top-level comment; anything else must be a string.
  const hasParent = parentId !== undefined && parentId !== null && parentId !== "";
  if (hasParent && typeof parentId !== "string") return { ok: false, error: PARENT_ID_ERROR };
  return {
    ok: true,
    data: {
      eventId,
      content: text,
      parentId: hasParent ? (parentId as string) : null,
      eventName: optionalText(body.eventName),
      eventLeague: optionalText(body.eventLeague),
      eventDate: parseEventDate(body.eventDate),
    },
  };
}

const reportSchema = z.object({
  reason: z.enum(REPORT_REASONS),
  details: z.unknown().optional(),
});

/** POST /api/comments/:id/report body. Details longer than 300 characters are cut, not refused. */
export function validateReport(body: unknown): Validation<{ reason: ReportReasonInput; details: string | null }> {
  const result = reportSchema.safeParse(body);
  if (!result.success) return { ok: false, error: REASON_ERROR };
  const { details } = result.data;
  const text = typeof details === "string" ? details.slice(0, REPORT_DETAILS_MAX_LENGTH) : "";
  return { ok: true, data: { reason: result.data.reason, details: text || null } };
}

export type CommentSort = "newest" | "top";

export interface PageQuery {
  cursor: string | null;
  limit: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a comment id shape (uuid); anything else can't be a comment. */
export function isCommentId(value: string): boolean {
  return UUID.test(value);
}

/**
 * ?cursor & ?limit. A missing, non-numeric or out-of-range limit becomes 20
 * (laneta-server passed NaN on to the database); limits above 50 become 50.
 * A cursor that isn't a comment id is refused.
 */
export function parsePageQuery(params: URLSearchParams): Validation<PageQuery> {
  const cursor = params.get("cursor") || null;
  if (cursor !== null && !isCommentId(cursor)) return { ok: false, error: CURSOR_ERROR };
  const raw = Number.parseInt(params.get("limit") ?? "", 10);
  const limit = Number.isNaN(raw) || raw < 1 ? DEFAULT_PAGE_SIZE : Math.min(raw, MAX_PAGE_SIZE);
  return { ok: true, data: { cursor, limit } };
}

/** ?sort=top orders by likes; anything else is newest first. */
export function parseSort(params: URLSearchParams): CommentSort {
  return params.get("sort") === "top" ? "top" : "newest";
}
