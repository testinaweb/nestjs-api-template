import { errorMessage } from '#src/common/error-message.js';
import {
  jobOptions,
  producerConnection,
  withTimeout,
  workerConnection,
} from './bullmq.js';

describe('BullMQ helpers', () => {
  it('makes the producer fail fast instead of queueing commands offline', () => {
    expect(
      producerConnection({ host: 'valkey', port: 6379, tls: true }),
    ).toEqual({
      host: 'valkey',
      port: 6379,
      tls: {},
      enableOfflineQueue: false,
    });
  });

  it('lets a worker wait without a retry limit, as BullMQ requires', () => {
    expect(workerConnection({ host: 'localhost', port: 6379 })).toEqual({
      host: 'localhost',
      port: 6379,
      tls: undefined,
      maxRetriesPerRequest: null,
    });
  });

  it('retries with exponential backoff and keeps failed jobs a while', () => {
    expect(
      jobOptions({
        attempts: 3,
        backoffMs: 30_000,
        failedRetentionSeconds: 60,
      }),
    ).toEqual({
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      removeOnFail: { age: 60 },
    });
  });

  it('passes through work that settles in time', async () => {
    await expect(withTimeout(Promise.resolve('added'), 50)).resolves.toBe(
      'added',
    );
  });

  it('gives up on a queue that does not answer in time', async () => {
    await expect(withTimeout(new Promise(() => {}), 10)).rejects.toThrow(
      'Queue did not answer within 10 ms',
    );
  });

  it('describes non-Error throwables', () => {
    expect(errorMessage('boom')).toBe('boom');
  });
});
