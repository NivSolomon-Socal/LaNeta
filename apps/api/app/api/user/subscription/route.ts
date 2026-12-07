import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/user/subscription — the user's plan ({ name, type }), as in laneta-server. */
export const GET = withAuth(
  async (_req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");
    return Response.json({ success: true, subscription: auth.user.subscription });
  },
  { allowMissingUser: true },
);
