import { checkDatabase } from "@/lib/db-health";
import { withErrors } from "@/lib/errors";

export const dynamic = "force-dynamic";

export const GET = withErrors(async () => {
  const db = await checkDatabase();
  const ok = db === "ok";

  return Response.json(
    {
      status: ok ? "ok" : "degraded",
      db,
      timestamp: new Date().toISOString(),
    },
    { status: ok ? 200 : 503 },
  );
}, "health");
