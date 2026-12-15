import { withRole } from "@/lib/auth";
import { RATE_LIMITS, withRateLimit } from "@/lib/rate-limit";
import { withSports } from "@/lib/sports";
import { trackAdmin } from "@/lib/analytics";

export const dynamic = "force-dynamic";
// The run asks a model to rank the games and fetches odds for every pick.
export const maxDuration = 300;

/**
 * POST /api/top-events/populate?vendor= — runs the hot-game accumulation now and
 * answers when it has finished (laneta-server routes/topEvents.js, same answer:
 * `scheduler`, `hotGamesCount`, `_accumulation`). 501 for a vendor whose provider
 * can't run it.
 *
 * Deliberate difference: laneta-server only rate-limited this route, so anyone
 * could start a model-backed run. Here it needs the admin or superadmin role (or
 * the internal API key) and the sensitive rate limit.
 */
export const POST = withRateLimit(
  withRole(
    ["admin", "superadmin"],
    async (req, auth) => {
      const response = await withSports(req, "top-events-populate", async (sports) => {
        if (!sports.populate) {
          const { SportsError } = await import("@laneta/sports");
          throw new SportsError(501, "This endpoint is not available for this vendor");
        }
        return sports.populate();
      });
      trackAdmin(auth, null, "admin_top_events_populated", { status: response.status });
      return response;
    },
    { allowApiKey: true },
  ),
  RATE_LIMITS.sensitive,
);
