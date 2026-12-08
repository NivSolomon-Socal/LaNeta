import { prisma } from "@laneta/db";

export type DbStatus = "ok" | "error";

// Runs a trivial query to confirm the database is reachable.
export async function checkDatabase(): Promise<DbStatus> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return "ok";
  } catch (error) {
    // warn, not error: Sentry turns console.error into events, and a monitor polling
    // /api/health during an outage would send one per probe. The 503 is the alert.
    console.warn("[health] database check failed", error);
    return "error";
  }
}
