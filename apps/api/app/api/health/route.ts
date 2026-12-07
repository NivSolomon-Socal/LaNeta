import { checkDatabase } from "@/lib/db-health";
import { checkRedis } from "@/lib/redis-health";
import { withErrors } from "@/lib/errors";

export const dynamic = "force-dynamic";

// 503 only when the database is down. Redis is reported but optional:
// without it (unset or down) the API still serves requests, with cache misses
// and rate limits counted per instance.
export const GET = withErrors(async () => {
  const [db, redis] = await Promise.all([checkDatabase(), checkRedis()]);
  const ok = db === "ok";

  return Response.json(
    {
      status: ok ? "ok" : "degraded",
      db,
      redis,
      timestamp: new Date().toISOString(),
    },
    { status: ok ? 200 : 503 },
  );
}, "health");
