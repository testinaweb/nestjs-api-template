import type { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import type { Repository } from 'typeorm';
import type { TaskEntity } from '#src/entities/task.entity.js';
import type { TaskCreatedJob } from '#src/task-events/task-events.constants.js';
import {
  TaskEventsWorker,
  type TaskCreatedResult,
} from './task-events.worker.js';

/** Exposes the protected `process()` so it can be tested without BullMQ. */
class TestableWorker extends TaskEventsWorker {
  run(job: Job<TaskCreatedJob, TaskCreatedResult>) {
    return this.process(job);
  }
}

const config = {
  getOrThrow: () => ({ host: 'localhost', port: 6379 }),
} as unknown as ConfigService;

function job(taskId: string) {
  return { data: { taskId } } as Job<TaskCreatedJob, TaskCreatedResult>;
}

describe('TaskEventsWorker', () => {
  it('processes a task that exists', async () => {
    const repo = { findOne: jest.fn().mockResolvedValue({ id: '01T' }) };
    const worker = new TestableWorker(
      config,
      repo as unknown as Repository<TaskEntity>,
    );
    await expect(worker.run(job('01T'))).resolves.toEqual({
      taskId: '01T',
      found: true,
    });
    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: '01T' } });
  });

  it('skips a task deleted before the job ran, without failing it', async () => {
    const repo = { findOne: jest.fn().mockResolvedValue(null) };
    const worker = new TestableWorker(
      config,
      repo as unknown as Repository<TaskEntity>,
    );
    await expect(worker.run(job('gone'))).resolves.toEqual({
      taskId: 'gone',
      found: false,
    });
  });
});
