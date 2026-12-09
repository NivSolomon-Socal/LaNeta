import { getBalance } from "@laneta/core/tremendous";
import { adminRoute } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/rewards/tremendous/balance — the funding source's balance
 * for the dashboard: `{ availableCents, currency, lowBalance, method }`
 * (cached 60 seconds). 502 when Tremendous fails, 500 when it isn't configured.
 * Admin or superadmin; not behind the switch.
 */
export const GET = adminRoute("admin/rewards/balance", {}, async () => {
  return Response.json({ success: true, data: await getBalance() });
});
