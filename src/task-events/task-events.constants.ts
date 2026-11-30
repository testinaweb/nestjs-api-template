import type { RetryPolicy } from '#src/queue/bullmq.js';

/**
 * Example queue (shared by producer in `services/api` and consumer in
 * `services/worker`, hence it lives in `src/`). Copy this shape for a real queue,
 * then delete it together with the `tasks` example.
 *
 * A job carries only ids — the consumer loads the current state from the database,
 * so a job is never stale and the payload never holds PII.
 */
export const TASK_EVENTS_QUEUE = 'task-events';
export const TASK_CREATED_JOB = 'task-created';

export interface TaskCreatedJob {
  taskId: string;
}

export const TASK_EVENTS_RETRY: RetryPolicy = {
  attempts: 5,
  backoffMs: 10_000,
  failedRetentionSeconds: 7 * 24 * 3600,
};

/** An enqueue must answer within this, or the producer gives up (never hangs a request). */
export const ENQUEUE_TIMEOUT_MS = 2_000;
