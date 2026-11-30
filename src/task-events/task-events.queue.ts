import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { errorMessage } from '#src/common/error-message.js';
import type { ValkeyConfig } from '#src/config/configuration.js';
import {
  jobOptions,
  producerConnection,
  withTimeout,
} from '#src/queue/bullmq.js';
import {
  ENQUEUE_TIMEOUT_MS,
  TASK_CREATED_JOB,
  TASK_EVENTS_QUEUE,
  TASK_EVENTS_RETRY,
  type TaskCreatedJob,
} from './task-events.constants.js';

/**
 * Producer side of the example `task-events` queue.
 *
 * The job id is the task id, so publishing twice is a no-op. Publishing never throws:
 * by the time it runs the task is already committed, so a Valkey outage must not turn
 * a successful write into a 500. It answers whether the job was queued — a real
 * project should also have a periodic reconcile job that re-queues anything missed.
 */
@Injectable()
export class TaskEventsQueue implements OnApplicationShutdown {
  private readonly logger = new Logger(TaskEventsQueue.name);
  private readonly queue: Queue<TaskCreatedJob>;

  constructor(config: ConfigService) {
    this.queue = new Queue<TaskCreatedJob>(TASK_EVENTS_QUEUE, {
      connection: producerConnection(config.getOrThrow<ValkeyConfig>('valkey')),
      defaultJobOptions: jobOptions(TASK_EVENTS_RETRY),
    });
    this.queue.on('error', (error) =>
      this.logger.warn(`Queue error: ${error.message}`),
    );
  }

  async publishCreated(taskId: string): Promise<boolean> {
    try {
      await withTimeout(
        this.queue.add(TASK_CREATED_JOB, { taskId }, { jobId: taskId }),
        ENQUEUE_TIMEOUT_MS,
      );
      return true;
    } catch (error) {
      this.logger.warn(
        `Could not queue ${TASK_CREATED_JOB} for task ${taskId}: ${errorMessage(error)}`,
      );
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
