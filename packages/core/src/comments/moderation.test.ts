import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMMENT_MODERATION_JOB_OPTIONS,
  MODERATION_SYSTEM_PROMPT,
  createOpenAiClassifier,
  moderateComment,
  parseVerdict,
  type CommentClassifier,
} from "./moderation";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];

async function newComment(status: "active" | "flagged" | "removed" = "active", content = "Buen partido") {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const user = await db.user.create({ data: { clerkId, email: `${clerkId}@example.com` } });
  return db.comment.create({ data: { eventId: `ev_${randomUUID()}`, userId: user.id, content, status } });
}

const classifierSaying = (verdict: { toxic: boolean; reason: string | null }): CommentClassifier => ({
  classify: vi.fn().mockResolvedValue(verdict),
});

/** A fetch that answers like the OpenAI chat completions API with `content`. */
function openAiFetch(content: string | null, status = 200) {
  return vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status }),
  );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
});
afterAll(() => db.$disconnect());

describe("moderateComment", () => {
  it("flags a toxic comment with the model's reason, sending the comment text to the classifier", async () => {
    const comment = await newComment("active", "texto a revisar");
    const classifier = classifierSaying({ toxic: true, reason: "harassment" });
    expect(await moderateComment(comment.id, { classifier, db })).toBe("flagged");
    expect(classifier.classify).toHaveBeenCalledWith("texto a revisar");
    expect(await db.comment.findUnique({ where: { id: comment.id } })).toMatchObject({
      status: "flagged",
      moderationNote: "harassment",
    });
  });

  it("uses the default note when the model gives no reason", async () => {
    const comment = await newComment();
    await moderateComment(comment.id, { classifier: classifierSaying({ toxic: true, reason: null }), db });
    expect((await db.comment.findUnique({ where: { id: comment.id } }))?.moderationNote).toBe("AI flagged as toxic");
  });

  it("leaves a clean comment alone", async () => {
    const comment = await newComment();
    expect(await moderateComment(comment.id, { classifier: classifierSaying({ toxic: false, reason: null }), db })).toBe("clean");
    expect((await db.comment.findUnique({ where: { id: comment.id } }))?.status).toBe("active");
  });

  it("skips missing, removed and already flagged comments without calling the classifier", async () => {
    const classifier = classifierSaying({ toxic: true, reason: "x" });
    expect(await moderateComment(randomUUID(), { classifier, db })).toBe("skipped");
    for (const status of ["removed", "flagged"] as const) {
      const comment = await newComment(status);
      expect(await moderateComment(comment.id, { classifier, db })).toBe("skipped");
      expect((await db.comment.findUnique({ where: { id: comment.id } }))?.status).toBe(status);
    }
    expect(classifier.classify).not.toHaveBeenCalled();
  });

  it("doesn't flag a comment removed while the classifier was running", async () => {
    const comment = await newComment();
    const classifier: CommentClassifier = {
      classify: async () => {
        await db.comment.update({ where: { id: comment.id }, data: { status: "removed" } });
        return { toxic: true, reason: "spam" };
      },
    };
    expect(await moderateComment(comment.id, { classifier, db })).toBe("skipped");
    expect((await db.comment.findUnique({ where: { id: comment.id } }))?.status).toBe("removed");
  });

  it("fails open when the classifier throws", async () => {
    const comment = await newComment();
    const classifier: CommentClassifier = { classify: vi.fn().mockRejectedValue(new Error("OpenAI responded 500")) };
    expect(await moderateComment(comment.id, { classifier, db })).toBe("failed");
    expect((await db.comment.findUnique({ where: { id: comment.id } }))?.status).toBe("active");
  });

  it("skips with a warning when there is no classifier (no OPENAI_API_KEY)", async () => {
    const comment = await newComment();
    expect(await moderateComment(comment.id, { classifier: null, db })).toBe("skipped");
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("OPENAI_API_KEY"));
  });

  it("cuts a long reason to 500 characters", async () => {
    const comment = await newComment();
    await moderateComment(comment.id, { classifier: classifierSaying({ toxic: true, reason: "r".repeat(800) }), db });
    expect((await db.comment.findUnique({ where: { id: comment.id } }))?.moderationNote).toHaveLength(500);
  });
});

describe("parseVerdict", () => {
  it("reads toxic and reason", () => {
    expect(parseVerdict('{"toxic": true, "reason": " spam "}')).toEqual({ toxic: true, reason: "spam" });
    expect(parseVerdict('{"toxic": false, "reason": null}')).toEqual({ toxic: false, reason: null });
  });

  it("flags only on toxic === true", () => {
    expect(parseVerdict('{"toxic": "false"}').toxic).toBe(false);
    expect(parseVerdict('{"toxic": 1}').toxic).toBe(false);
    expect(parseVerdict("{}")).toEqual({ toxic: false, reason: null });
  });

  it("throws on an empty answer, invalid JSON or a non-object", () => {
    for (const text of [null, undefined, "", "  ", "not json", "[]", "true", "null"]) {
      expect(() => parseVerdict(text)).toThrow();
    }
  });
});

describe("createOpenAiClassifier", () => {
  it("returns null without an API key", () => {
    expect(createOpenAiClassifier({ apiKey: "" })).toBeNull();
  });

  it("sends laneta-server's request and reads the verdict", async () => {
    const fetchFn = openAiFetch('{"toxic": true, "reason": "threat"}');
    const classifier = createOpenAiClassifier({ apiKey: "sk-test", fetch: fetchFn });
    expect(await classifier!.classify("hola")).toEqual({ toxic: true, reason: "threat" });

    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer sk-test");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init?.body as string)).toEqual({
      model: "gpt-4o-mini",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: MODERATION_SYSTEM_PROMPT },
        { role: "user", content: "hola" },
      ],
    });
  });

  it("throws on an HTTP error or an empty answer", async () => {
    await expect(createOpenAiClassifier({ apiKey: "k", fetch: openAiFetch("{}", 429) })!.classify("x")).rejects.toThrow("429");
    await expect(createOpenAiClassifier({ apiKey: "k", fetch: openAiFetch(null) })!.classify("x")).rejects.toThrow("empty");
  });
});

it("keeps laneta-server's queue settings", () => {
  expect(COMMENT_MODERATION_JOB_OPTIONS).toEqual({
    delay: 2000,
    attempts: 2,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: 100,
    removeOnFail: 50,
  });
});
