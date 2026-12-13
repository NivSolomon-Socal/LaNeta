import { getBalance } from "@laneta/core/tremendous";
import { adminRoute } from "@/lib/tremendous-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/rewards/tremendous/balance — the funding source's balance
 * for the dashboard: `{ availableCents, currency, lowBalance, method }`
 * (cached 60 seconds). 502 when Tremendous fails, 500 when it isn't configured.
 * Admin or superadmin; not behind the switch.
 *
 * `currency` is "USD" when Tremendous doesn't say, as laneta-server answered: the
 * admin app formats the balance with it (Intl currency) and throws on null.
 * Core keeps null, so the balance check still knows the currency is unknown.
 */
export const GET = adminRoute("admin/rewards/balance", {}, async () => {
  const balance = await getBalance();
  return Response.json({ success: true, data: { ...balance, currency: balance.currency ?? "USD" } });
});
