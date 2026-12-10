import { updateAdminNotes } from "@laneta/core/tremendous";
import { jsonError } from "@/lib/http";
import { adminRoute, claimId, readOptionalJson } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/rewards/claims/:id/notes — `{ notes }` on the claim's
 * order (null clears it; cut at 4000 characters). 404 without an order.
 * Admin or superadmin, 10 a minute, not behind the switch. Responds
 * `{ success, data: <order> }`. Audit row `rewards.claim.notes_update` (length only, not the text).
 */
export const PATCH = adminRoute("admin/rewards/notes", { sensitive: true }, async ({ req, params, audit }) => {
  const body = await readOptionalJson(req);
  if (!body) return jsonError(400, "Invalid JSON");
  const order = await updateAdminNotes(claimId(params), body.notes);
  const length = typeof body.notes === "string" ? body.notes.length : 0;
  await audit({ action: "rewards.claim.notes_update", targetId: claimId(params), targetType: "UserStation", details: { length } });
  return Response.json({ success: true, data: order });
});
