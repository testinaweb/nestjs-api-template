import type { ConnectionOptions, DefaultJobOptions } from 'bullmq';
import type { ValkeyConfig } from '#src/config/configuration.js';

/**
 * The producer's connection (API side, `Queue`): fails fast instead of buffering
 * commands while Valkey is unreachable, so a queue outage cannot hang a request.
 */
export function producerConnection(valkey: ValkeyConfig): ConnectionOptions {
  return {
    host: valkey.host,
    port: valkey.port,
    tls: valkey.tls ? {} : undefined,
    enableOfflineQueue: false,
  };
}

/**
 * A worker's connection (`Worker`): BullMQ's blocking commands must wait without a
 * retry limit, and it refuses to start otherwise.
 */
export function workerConnection(valkey: ValkeyConfig): ConnectionOptions {
  return {
    host: valkey.host,
    port: valkey.port,
    tls: valkey.tls ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

export interface RetryPolicy {
  attempts: number;
  backoffMs: number;
  failedRetentionSeconds: number;
}

/**
 * Default job options for every queue: retries with exponential backoff, completed
 * jobs dropped (so the same job id can be queued again), failed jobs kept a while for
 * inspection.
 */
export function jobOptions(retry: RetryPolicy): DefaultJobOptions {
  return {
    attempts: retry.attempts,
    backoff: { type: 'exponential', delay: retry.backoffMs },
    removeOnComplete: true,
    removeOnFail: { age: retry.failedRetentionSeconds },
  };
}

/** `work`, or a rejection once `ms` pass: an enqueue must never stall its caller. */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Queue did not answer within ${ms} ms`)),
      ms,
    );
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
