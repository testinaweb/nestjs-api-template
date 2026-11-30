import type { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';

type Processor = (job: Job) => Promise<unknown>;
type Listener = (...args: unknown[]) => void;

const fakeWorker = {
  processor: undefined as Processor | undefined,
  listeners: new Map<string, Listener>(),
  running: true,
  clientStatus: 'ready',
  options: undefined as unknown,
  close: jest.fn().mockResolvedValue(undefined),
};

jest.mock('bullmq', () => ({
  Worker: jest
    .fn()
    .mockImplementation(
      (_queue: string, processor: Processor, options: unknown) => {
        fakeWorker.processor = processor;
        fakeWorker.options = options;
        return {
          on: (event: string, listener: Listener) =>
            fakeWorker.listeners.set(event, listener),
          isRunning: () => fakeWorker.running,
          getBackend: () => ({
            client: Promise.resolve({
              get status() {
                return fakeWorker.clientStatus;
              },
            }),
          }),
          close: fakeWorker.close,
        };
      },
    ),
}));

import { QueueWorker } from './queue-worker.js';

const config = {
  getOrThrow: () => ({ host: 'localhost', port: 6379 }),
} as unknown as ConfigService;

class TestWorker extends QueueWorker<{ n: number }, number> {
  readonly run = jest.fn((job: Job<{ n: number }>) =>
    Promise.resolve(job.data.n * 2),
  );
  readonly gaveUp = jest.fn().mockResolvedValue(undefined);
  readonly exited = jest.fn();

  constructor() {
    super(config, { queue: 'test', concurrency: 2, jobTimeoutMs: 1_000 });
  }

  protected process(job: Job<{ n: number }, number>): Promise<number> {
    return this.run(job);
  }

  protected onGaveUp(job: Job<{ n: number }, number>, error: Error) {
    return this.gaveUp(job, error) as Promise<void>;
  }

  protected exitProcess(): void {
    this.exited();
  }
}

function job(state: string, n = 21): Job {
  return {
    id: 'job-1',
    data: { n },
    attemptsMade: 0,
    getState: () => Promise.resolve(state),
  } as unknown as Job;
}

describe('QueueWorker', () => {
  let worker: TestWorker;

  beforeEach(() => {
    fakeWorker.listeners.clear();
    fakeWorker.running = true;
    fakeWorker.clientStatus = 'ready';
    worker = new TestWorker();
    worker.onApplicationBootstrap();
  });

  it('consumes its queue with a worker connection and the given concurrency', () => {
    expect(fakeWorker.options).toMatchObject({
      concurrency: 2,
      connection: { maxRetriesPerRequest: null },
    });
  });

  it('returns what process() returns', async () => {
    await expect(fakeWorker.processor?.(job('active'))).resolves.toBe(42);
  });

  it('exits the process when a job runs past its time limit', async () => {
    jest.useFakeTimers();
    try {
      worker.run.mockReturnValueOnce(new Promise(() => {}));
      void fakeWorker.processor?.(job('active'));
      await jest.advanceTimersByTimeAsync(1_000);
      expect(worker.exited).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not exit for a job that finishes in time', async () => {
    jest.useFakeTimers();
    try {
      await fakeWorker.processor?.(job('active'));
      await jest.advanceTimersByTimeAsync(5_000);
      expect(worker.exited).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('rethrows a failed attempt so BullMQ retries it', async () => {
    worker.run.mockRejectedValueOnce(new Error('flaky'));
    await expect(fakeWorker.processor?.(job('active'))).rejects.toThrow(
      'flaky',
    );
  });

  it('calls onGaveUp only after the final attempt', async () => {
    const onFailed = fakeWorker.listeners.get('failed');
    // The listener fires-and-forgets its async handler; let it settle before asserting.
    onFailed?.(job('delayed'), new Error('will retry'));
    await new Promise(setImmediate);
    expect(worker.gaveUp).not.toHaveBeenCalled();

    onFailed?.(job('failed'), new Error('for good'));
    await new Promise(setImmediate);
    expect(worker.gaveUp).toHaveBeenCalledTimes(1);
  });

  it('is healthy while running with a ready connection', async () => {
    await expect(worker.problem()).resolves.toBeNull();
  });

  it('reports a worker that stopped running', async () => {
    fakeWorker.running = false;
    await expect(worker.problem()).resolves.toBe('the worker is not running');
  });

  it('reports a Valkey connection that is not ready', async () => {
    fakeWorker.clientStatus = 'reconnecting';
    await expect(worker.problem()).resolves.toBe('Valkey is reconnecting');
  });

  it('closes the worker on shutdown', async () => {
    await worker.onApplicationShutdown();
    expect(fakeWorker.close).toHaveBeenCalled();
  });
});
