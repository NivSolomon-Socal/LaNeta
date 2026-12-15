import { getAnalytics } from "@/lib/analytics";
import { withAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/user/subscription — the user's plan ({ name, type }), as in laneta-server. PostHog: "subscription_viewed". */
export const GET = withAuth(
  async (_req, auth) => {
    if (auth.kind === "internal") return jsonError(400, "Not available for internal API key requests");
    if (auth.kind === "pending") return jsonError(404, "User not found");
    getAnalytics().trackUser(auth.user, "subscription_viewed", {
      plan_name: auth.user.subscription?.name ?? null,
      plan_type: auth.user.subscription?.type ?? null,
    });
    return Response.json({ success: true, subscription: auth.user.subscription });
  },
  { allowMissingUser: true },
);
