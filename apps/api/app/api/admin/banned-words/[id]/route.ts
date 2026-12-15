import { removeBannedWord } from "@laneta/core/comments-admin";
import { ADMIN_ROLES, adminActor, routeId } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { prisma } from "@laneta/db";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";

/** DELETE /api/admin/banned-words/:id — admins. Changed: an unknown id is a 404 (was a 500); audited. */
export const DELETE = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      const id = await routeId(ctx);
      const word = await prisma.bannedWord.findUnique({ where: { id }, select: { word: true } }).catch(() => null);
      if (!(await removeBannedWord(adminActor(req, auth), id))) return jsonError(404, "Banned word not found");
      trackAdmin(auth, null, "admin_banned_word_removed", { word: word?.word ?? id });
      return Response.json({ success: true });
    } catch (error) {
      console.error("[admin/banned-words/:id] failed:", error);
      return jsonError(500, "Failed to delete banned word");
    }
  },
  { allowApiKey: true },
);
