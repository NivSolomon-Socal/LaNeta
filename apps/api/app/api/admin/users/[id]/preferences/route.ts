import { overrideUserPreferences, pickPreferenceOverrides } from "@laneta/core/admin";
import { ADMIN_ROLES, adminActor, readJson, routeId } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** PATCH /api/admin/users/:id/preferences { alerts?, sportsAlerts?, weeklyDigest?, promotions? } — admins. */
export const PATCH = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      const overrides = pickPreferenceOverrides(await readJson(req));
      if (Object.keys(overrides).length === 0) return jsonError(400, "No valid preference fields provided");

      const prefs = await overrideUserPreferences(adminActor(req, auth), await routeId(ctx), overrides);
      return prefs ? Response.json(prefs) : jsonError(404, "User not found");
    } catch (error) {
      console.error("[admin/users/:id/preferences] failed:", error);
      return jsonError(500, "Failed to update preferences");
    }
  },
  { allowApiKey: true },
);
