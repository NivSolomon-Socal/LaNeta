import { prisma } from "@laneta/db";
import { Redis } from "ioredis";
import { clerkTokenVerifier } from "./auth";
import { startEmailWorker } from "./email-worker";
import { createWorkerServer } from "./server";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");

const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
redis.on("error", (e) => console.warn("[worker] redis:", e.message));

const origins = (process.env.CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);

const { httpServer, close } = createWorkerServer({
  redis,
  verifyToken: clerkTokenVerifier,
  corsOrigin: origins.length > 0 ? origins : true,
  getRole: async (clerkId) => (await prisma.user.findUnique({ where: { clerkId }, select: { role: true } }))?.role ?? null,
  // updateMany: the User row may not exist yet while signup is still syncing from Clerk.
  onUserOnline: async (clerkId) => {
    await prisma.user.updateMany({ where: { clerkId }, data: { lastSignedInAt: new Date() } });
  },
});

// BullMQ consumer of the `email` queue (sends through Resend; needs RESEND_API_KEY).
const emailWorker = startEmailWorker(redisUrl);

const port = Number(process.env.PORT ?? 4100);
httpServer.listen(port, () => console.log(`[worker] listening on :${port}`));

async function shutdown(signal: string) {
  console.log(`[worker] ${signal}, shutting down`);
  // Let in-flight email jobs finish, then drop the sockets.
  await Promise.allSettled([emailWorker.close(), close()]);
  redis.disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
