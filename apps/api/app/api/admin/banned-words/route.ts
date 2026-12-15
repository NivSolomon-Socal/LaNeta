import { addBannedWord, listBannedWords } from "@laneta/core/comments-admin";
import { ADMIN_ROLES, adminActor, readJson } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** GET /api/admin/banned-words — admins. { data: words }, A to Z. */
export const GET = withRole(
  ADMIN_ROLES,
  async (_req, auth) => {
    try {
      const words = await listBannedWords();
      trackAdmin(auth, null, "admin_banned_words_viewed", { count: words.length });
      return Response.json({ success: true, data: words });
    } catch (error) {
      console.error("[admin/banned-words] failed:", error);
      return jsonError(500, "Failed to fetch banned words");
    }
  },
  { allowApiKey: true },
);

/**
 * POST /api/admin/banned-words { word, language? = "both" } — admins; 201 { data }.
 * Changed: a word that already exists is a 409 (was a 500); the change is audited.
 */
export const POST = withRole(
  ADMIN_ROLES,
  async (req, auth) => {
    try {
      const body = ((await readJson(req)) ?? {}) as { word?: unknown; language?: unknown };
      if (typeof body.word !== "string" || !body.word.trim()) return jsonError(400, "word required");
      const language = typeof body.language === "string" && body.language.trim() ? body.language.trim() : "both";

      const result = await addBannedWord(adminActor(req, auth), body.word, language);
      if (result.status === "duplicate") return jsonError(409, "Word already exists");
      trackAdmin(auth, null, "admin_banned_word_added", { word: body.word.trim() });
      return Response.json({ success: true, data: result.word }, { status: 201 });
    } catch (error) {
      console.error("[admin/banned-words] add failed:", error);
      return jsonError(500, "Failed to add banned word");
    }
  },
  { allowApiKey: true },
);
