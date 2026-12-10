import { listHotGames } from "@laneta/core/admin-ops";
import { ADMIN_ROLES } from "@/lib/admin";
import { withRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/hot-games?search&sport&page&limit — admins. The accumulated hot
 * games with the scheduler status: { hotGames, metadata, scheduler, total, page,
 * limit, totalPages, sports }. Until the worker registers the top-events gateway
 * the list is empty and scheduler is { available: false, status: "unknown" }.
 */
export const GET = withRole(
  ADMIN_ROLES,
  async (req) => {
    try {
      return Response.json(await listHotGames(new URL(req.url).searchParams));
    } catch (error) {
      console.error("[admin/hot-games] failed:", error);
      return Response.json({ error: "Failed to get hot games" }, { status: 500 });
    }
  },
  { allowApiKey: true },
);
