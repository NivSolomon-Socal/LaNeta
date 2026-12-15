import { overrideUserPreferences, pickPreferenceOverrides } from "@laneta/core/admin";
import { ADMIN_ROLES, adminActor, readJson, routeId } from "@/lib/admin";
import { withRole } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { findPerson, getAnalytics, signedInUser, trackAdmin } from "@/lib/analytics";
import type { Change } from "@laneta/analytics";
import { prisma } from "@laneta/db";

export const dynamic = "force-dynamic";

/** PATCH /api/admin/users/:id/preferences { alerts?, sportsAlerts?, weeklyDigest?, promotions? } — admins. */
export const PATCH = withRole(
  ADMIN_ROLES,
  async (req, auth, ctx) => {
    try {
      const overrides = pickPreferenceOverrides(await readJson(req));
      if (Object.keys(overrides).length === 0) return jsonError(400, "No valid preference fields provided");

      const targetId = await routeId(ctx);
      const before = await prisma.userPreferences.findUnique({ where: { userId: targetId } });
      const prefs = await overrideUserPreferences(adminActor(req, auth), targetId, overrides);
      if (!prefs) return jsonError(404, "User not found");
      // PostHog "admin_user_preferences_changed": each field's old and new value.
      const changes: Record<string, Change<unknown>> = {};
      for (const [field, to] of Object.entries(overrides)) {
        const from = before ? (before as Record<string, unknown>)[field] : null;
        if (from !== to) changes[field] = { from: from ?? null, to };
      }
      const target = await findPerson(targetId);
      trackAdmin(auth, target, "admin_user_preferences_changed", { changed_fields: Object.keys(changes), changes });
      // Alerts back on after they were off (suppressed or opted out): user_unsuppressed under the user.
      if (target && changes.alerts?.from === false && changes.alerts.to === true) {
        const admin = signedInUser(auth);
        getAnalytics().trackUser(target, "user_unsuppressed", {
          reason: "admin",
          list: "all",
          by_user_id: admin?.id ?? null,
          by_email: admin?.email ?? null,
        });
      }
      return Response.json(prefs);
    } catch (error) {
      console.error("[admin/users/:id/preferences] failed:", error);
      return jsonError(500, "Failed to update preferences");
    }
  },
  { allowApiKey: true },
);
