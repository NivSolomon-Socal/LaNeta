import type { RedisClient } from "@laneta/redis";
import { Queue, RateLimitError, Worker, type Processor } from "bullmq";

export interface QueueConsumer<Data = unknown, Result = unknown> {
  /** BullMQ queue name; the producer in @laneta/core uses the same one. */
  queue: string;
  process: Processor<Data, Result>;
  /** Jobs processed at once by this worker (laneta-server: email 2, moderation 3). */
  concurrency?: number;
  /** At most `max` jobs per `duration` ms, across all workers of the queue. */
  limiter?: { max: number; duration: number };
  /**
   * For an error that means "the provider is rate limiting us", the ms to pause the
   * whole queue; null for any other error. The job is then retried after the pause
   * without counting an attempt (laneta-server's email worker on a Resend 429).
   * Needs `limiter`: BullMQ only honours manual rate limits on a rate-limited worker.
   */
  rateLimitDelay?: (error: unknown) => number | null;
}

export interface QueueConsumerStatus {
  kind: "queue";
  name: string;
  concurrency: number;
  running: boolean;
  completed: number;
  failed: number;
  /** Times the queue was paused by `rateLimitDelay`. */
  rateLimited: number;
  lastCompletedAt: string | null;
  lastFailedAt: string | null;
  lastError: string | null;
}

export interface QueueConsumersOptions {
  consumers: QueueConsumer<any, any>[];
  /** A new blocking connection per consumer (`createRedisClient(url, { blocking: true })`). */
  connection: () => RedisClient;
  /** BullMQ key prefix (default `bull`); tests use their own. */
  prefix?: string;
  log?: Pick<Console, "info" | "warn" | "error">;
}

export function createQueueConsumers(options: QueueConsumersOptions) {
  const { log = console } = options;
  const names = new Set<string>();
  for (const c of options.consumers) {
    if (names.has(c.queue)) throw new Error(`Duplicate queue consumer: ${c.queue}`);
    // BullMQ uses ":" as its key separator; checked here so start() can't fail half-way.
    if (!c.queue || c.queue.includes(":")) throw new Error(`Invalid queue name: "${c.queue}"`);
    if (c.rateLimitDelay && !c.limiter) throw new Error(`Queue consumer ${c.queue}: rateLimitDelay needs a limiter`);
    names.add(c.queue);
  }

  interface State {
    consumer: QueueConsumer<any, any>;
    status: QueueConsumerStatus;
    worker?: Worker;
    /** Only for consumers with rateLimitDelay: pausing is a Queue operation. */
    queue?: Queue;
    connection?: RedisClient;
  }
  const states: State[] = options.consumers.map((consumer) => ({
    consumer,
    status: {
      kind: "queue",
      name: consumer.queue,
      concurrency: consumer.concurrency ?? 1,
      running: false,
      completed: 0,
      failed: 0,
      rateLimited: 0,
      lastCompletedAt: null,
      lastFailedAt: null,
      lastError: null,
    },
  }));

  function start(): void {
    for (const state of states) {
      if (state.worker) continue;
      const { consumer, status } = state;
      state.connection = options.connection();
      const prefix = options.prefix ? { prefix: options.prefix } : {};
      let processor = consumer.process;
      if (consumer.rateLimitDelay) {
        const queue = new Queue(consumer.queue, { connection: state.connection, ...prefix });
        queue.on("error", (error) => log.warn(`[queue] ${consumer.queue}: ${error.message}`));
        state.queue = queue;
        const delayFor = consumer.rateLimitDelay;
        processor = async (job, token) => {
          try {
            return await consumer.process(job, token);
          } catch (error) {
            const ms = delayFor(error);
            if (ms == null || ms <= 0) throw error;
            status.rateLimited += 1;
            log.warn(`[queue] ${consumer.queue}: rate limited, pausing the queue for ${ms} ms`);
            await queue.rateLimit(ms);
            throw new RateLimitError(); // back to waiting; not counted as an attempt
          }
        };
      }
      const worker = new Worker(consumer.queue, processor, {
        connection: state.connection,
        concurrency: status.concurrency,
        ...(consumer.limiter ? { limiter: consumer.limiter } : {}),
        ...prefix,
      });
      worker.on("completed", () => {
        status.completed += 1;
        status.lastCompletedAt = new Date().toISOString();
      });
      // Fired for every failed attempt; BullMQ retries per the job's own `attempts`/`backoff`.
      worker.on("failed", (job, error) => {
        status.failed += 1;
        status.lastFailedAt = new Date().toISOString();
        status.lastError = error.message;
        log.warn(`[queue] ${consumer.queue}: job ${job?.id ?? "?"} failed (attempt ${job?.attemptsMade ?? "?"}): ${error.message}`);
      });
      worker.on("error", (error) => log.warn(`[queue] ${consumer.queue}: ${error.message}`));
      state.worker = worker;
      status.running = true;
      log.info(`[queue] ${consumer.queue}: consuming (concurrency ${status.concurrency})`);
    }
  }

  /**
   * Stops taking new jobs and waits for active ones to finish (up to `timeoutMs`;
   * after that they're abandoned and BullMQ hands them to another worker once
   * their lock expires).
   */
  async function close(timeoutMs = 25_000): Promise<void> {
    const running = states.filter((s) => s.worker);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    const result = await Promise.race([Promise.allSettled(running.map((s) => s.worker!.close())), timedOut]);
    clearTimeout(timer);
    if (result === "timeout") {
      log.warn(`[queue] active jobs still going after ${timeoutMs} ms; closing anyway`);
      await Promise.allSettled(running.map((s) => s.worker!.close(true)));
    }
    for (const state of running) {
      await state.queue?.close().catch(() => {});
      state.queue = undefined;
      state.worker = undefined;
      state.status.running = false;
      state.connection?.disconnect();
      state.connection = undefined;
    }
  }

  function status(): QueueConsumerStatus[] {
    return states.map((s) => ({ ...s.status }));
  }

  return { start, close, status };
}
