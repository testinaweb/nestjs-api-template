import type { ConfigService } from '@nestjs/config';

const queue = {
  add: jest.fn(),
  on: jest.fn(),
  close: jest.fn().mockResolvedValue(undefined),
};
const queueConstructor = jest.fn();

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation((...args: unknown[]) => {
    queueConstructor(...args);
    return queue;
  }),
}));

import { TaskEventsQueue } from './task-events.queue.js';

const config = {
  getOrThrow: () => ({ host: 'localhost', port: 6379 }),
} as unknown as ConfigService;

describe('TaskEventsQueue', () => {
  beforeEach(() => jest.clearAllMocks());

  it('opens the queue with a fail-fast producer connection', () => {
    new TaskEventsQueue(config);
    const [name, options] = queueConstructor.mock.calls[0] as [
      string,
      { connection: { enableOfflineQueue?: boolean } },
    ];
    expect(name).toBe('task-events');
    expect(options.connection.enableOfflineQueue).toBe(false);
  });

  it('queues one job per task, keyed by the task id', async () => {
    queue.add.mockResolvedValue({});
    await expect(
      new TaskEventsQueue(config).publishCreated('01TASK'),
    ).resolves.toBe(true);
    expect(queue.add).toHaveBeenCalledWith(
      'task-created',
      { taskId: '01TASK' },
      { jobId: '01TASK' },
    );
  });

  it('never fails the caller when Valkey cannot be reached', async () => {
    queue.add.mockRejectedValue(new Error("Stream isn't writeable"));
    await expect(
      new TaskEventsQueue(config).publishCreated('01TASK'),
    ).resolves.toBe(false);
  });

  it('closes the queue on shutdown', async () => {
    await new TaskEventsQueue(config).onApplicationShutdown();
    expect(queue.close).toHaveBeenCalled();
  });
});
