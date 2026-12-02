import { prisma } from "@laneta/db";

export type DbStatus = "ok" | "error";

// Runs a trivial query to confirm the database is reachable.
export async function checkDatabase(): Promise<DbStatus> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return "ok";
  } catch (error) {
    console.error("[health] database check failed", error);
    return "error";
  }
}
