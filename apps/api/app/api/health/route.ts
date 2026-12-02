import { checkDatabase } from "@/lib/db-health";

export const dynamic = "force-dynamic";

export async function GET() {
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
}
