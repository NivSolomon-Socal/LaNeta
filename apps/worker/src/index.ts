import { prisma } from "@laneta/db";
import { closeSharedRedisClient, createRedisClient, getSharedRedisClient } from "@laneta/redis";
import { closeEmailQueue, onEmailsQueued } from "@laneta/core/email-queue";
import { clerkTokenVerifier } from "./auth";
import { createCronRunner, createQueueConsumers, cronJobs, queueConsumers, redisLock } from "./jobs";
import { createWorkerServer } from "./server";
import { createStatusPublisher } from "./status-publisher";
import { MANUAL_JOBS, startTriggerListener } from "./trigger-listener";
import { getAnalytics, setAnalyticsSource } from "@laneta/analytics";
import { trackEmailsQueued } from "./analytics";

// Every PostHog event from this process says server_app: "worker".
setAnalyticsSource("worker");
// PostHog email_queued for every email this worker puts on the queue (odds and hot-game emails).
onEmailsQueued((ids) => trackEmailsQueued(ids));

const redisUrl = process.env.REDIS_URL?.trim();
if (!redisUrl) throw new Error("REDIS_URL is not set");

// Blocking: the Socket.io adapter waits out a Redis outage instead of failing.
const redis = createRedisClient(redisUrl, { name: "worker", blocking: true });
// Fail fast: cron locks (a Redis outage skips a run instead of hanging it) and
// the realtime publisher in @laneta/core, which uses the same shared client.
const shared = getSharedRedisClient();
if (!shared) throw new Error("REDIS_URL is not set");

const cron = createCronRunner({ jobs: cronJobs, lock: redisLock(shared) });
const queues = createQueueConsumers({
  consumers: queueConsumers,
  connection: () => createRedisClient(redisUrl, { name: "worker:bullmq", blocking: true }),
});

const origins = (process.env.CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
// Any origin is allowed only outside production (local development); a production deploy
// without CORS_ORIGINS would reflect every origin with credentials, so it refuses to start.
if (origins.length === 0 && process.env.NODE_ENV === "production") throw new Error("CORS_ORIGINS is not set");

const { httpServer, close } = createWorkerServer({
  redis,
  verifyToken: clerkTokenVerifier,
  corsOrigin: origins.length > 0 ? origins : true,
  getRole: async (clerkId) => (await prisma.user.findUnique({ where: { clerkId }, select: { role: true } }))?.role ?? null,
  // updateMany: the User row may not exist yet while signup is still syncing from Clerk.
  onUserOnline: async (clerkId) => {
    await prisma.user.updateMany({ where: { clerkId }, data: { lastSignedInAt: new Date() } });
  },
  // /health is public: job errors can name internal hosts, so only say that one happened (the text is in the logs).
  health: () => ({ jobs: [...cron.status(), ...queues.status()].map((job) => ({ ...job, lastError: job.lastError === null ? null : "failed (see worker logs)" })) }),
});

// The admin API reads the job status from Redis and asks for manual runs on a Redis channel
// (@laneta/core/admin-ops worker-status): laneta-server's admin routes did both in-process.
const statusPublisher = createStatusPublisher({ redis: shared, collect: () => ({ cron: cron.status(), queues: queues.status() }) });
// Subscribe mode needs a connection of its own; blocking, so it waits out a Redis outage.
const triggerSubscriber = createRedisClient(redisUrl, { name: "worker:triggers", blocking: true });
const registered = new Set(cronJobs.map((job) => job.name));
const triggerListener = startTriggerListener({
  subscriber: triggerSubscriber,
  runNow: cron.runNow,
  manualJobs: new Set([...MANUAL_JOBS].filter((name) => registered.has(name))),
  onChange: statusPublisher.publishNow,
});

const port = Number(process.env.PORT ?? 4100);
httpServer.listen(port, () => {
  console.log(`[worker] listening on :${port}`);
  cron.start();
  queues.start();
  statusPublisher.start();
  console.log(`[worker] ${cronJobs.length} cron job(s), ${queueConsumers.length} queue consumer(s)`);
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[worker] ${signal}, shutting down`);
  // Railway sends SIGKILL 30 s after SIGTERM; leave on our own a bit before that.
  setTimeout(() => {
    console.warn("[worker] shutdown took too long, exiting");
    process.exit(1);
  }, 28_000).unref();
  // Order: no new cron runs (wait for current ones), no new queue jobs (wait for
  // active ones), then sockets, then the Redis connections everything above used.
  await (await triggerListener).close();
  await cron.stop(10_000);
  await queues.close(10_000);
  await close();
  await closeEmailQueue(); // the producer side (odds emails), on the shared connection closed below
  await statusPublisher.stop(); // admins see the worker as unavailable at once
  triggerSubscriber.disconnect();
  redis.disconnect();
  await closeSharedRedisClient();
  await getAnalytics().shutdown(); // sends the PostHog events still queued
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
