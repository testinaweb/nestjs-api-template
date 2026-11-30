import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { Job } from 'bullmq';
import { Repository } from 'typeorm';
import { TaskEntity } from '#src/entities/task.entity.js';
import { QueueWorker } from '#src/queue/queue-worker.js';
import {
  TASK_EVENTS_QUEUE,
  type TaskCreatedJob,
} from '#src/task-events/task-events.constants.js';

export interface TaskCreatedResult {
  taskId: string;
  /** False when the task was deleted before the job ran — nothing left to do. */
  found: boolean;
}

/**
 * Example consumer: reacts to `task-created` jobs published by `services/api`. Real
 * work (send an email, call an external API, compute something) goes in `process()`.
 * Copy this shape for a real queue, then delete it with the `tasks` example.
 */
@Injectable()
export class TaskEventsWorker extends QueueWorker<
  TaskCreatedJob,
  TaskCreatedResult
> {
  constructor(
    config: ConfigService,
    @InjectRepository(TaskEntity)
    private readonly tasks: Repository<TaskEntity>,
  ) {
    super(config, {
      queue: TASK_EVENTS_QUEUE,
      concurrency: 5,
      jobTimeoutMs: 5 * 60_000,
    });
  }

  protected async process(
    job: Job<TaskCreatedJob, TaskCreatedResult>,
  ): Promise<TaskCreatedResult> {
    const { taskId } = job.data;
    const task = await this.tasks.findOne({ where: { id: taskId } });
    if (!task) {
      this.logger.warn(`Task ${taskId} no longer exists, skipping`);
      return { taskId, found: false };
    }
    this.logger.log(`Task ${taskId} created`);
    return { taskId, found: true };
  }
}
