import type { RedisClient } from "@laneta/redis";
import { Worker, type Processor } from "bullmq";

export interface QueueConsumer<Data = unknown, Result = unknown> {
  /** BullMQ queue name; the producer in @laneta/core uses the same one. */
  queue: string;
  process: Processor<Data, Result>;
  /** Jobs processed at once by this worker (laneta-server: email 2, moderation 3). */
  concurrency?: number;
  /** At most `max` jobs per `duration` ms, across all workers of the queue. */
  limiter?: { max: number; duration: number };
}

export interface QueueConsumerStatus {
  kind: "queue";
  name: string;
  concurrency: number;
  running: boolean;
  completed: number;
  failed: number;
  lastCompletedAt: string | null;
  lastFailedAt: string | null;
  lastError: string | null;
}

export interface QueueConsumersOptions {
  consumers: QueueConsumer<any, any>[];
  /** A new blocking connection per consumer (`createRedisClient(url, { blocking: true })`). */
  connection: () => RedisClient;
  log?: Pick<Console, "info" | "warn" | "error">;
}

export function createQueueConsumers(options: QueueConsumersOptions) {
  const { log = console } = options;
  const names = new Set<string>();
  for (const c of options.consumers) {
    if (names.has(c.queue)) throw new Error(`Duplicate queue consumer: ${c.queue}`);
    // BullMQ uses ":" as its key separator; checked here so start() can't fail half-way.
    if (!c.queue || c.queue.includes(":")) throw new Error(`Invalid queue name: "${c.queue}"`);
    names.add(c.queue);
  }

  interface State {
    consumer: QueueConsumer<any, any>;
    status: QueueConsumerStatus;
    worker?: Worker;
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
      const worker = new Worker(consumer.queue, consumer.process, {
        connection: state.connection,
        concurrency: status.concurrency,
        ...(consumer.limiter ? { limiter: consumer.limiter } : {}),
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
