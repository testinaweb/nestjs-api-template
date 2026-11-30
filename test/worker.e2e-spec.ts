import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { QueueEvents } from 'bullmq';
import request from 'supertest';
import { JwtAuthGuard } from '#src/auth/jwt-auth.guard.js';
import type { ValkeyConfig } from '#src/config/configuration.js';
import { workerConnection } from '#src/queue/bullmq.js';
import { TASK_EVENTS_QUEUE } from '#src/task-events/task-events.constants.js';
import { AppModule } from '#services/api/src/app.module.js';
import { configureApp } from '#services/api/src/bootstrap.js';
import type { TaskCreatedResult } from '#services/worker/src/task-events.worker.js';
import { WorkerModule } from '#services/worker/src/worker.module.js';
import { httpServer } from './support/http-server.js';

/**
 * API and worker together against real Postgres + Valkey: creating a task through
 * the API queues a job that the worker consumes, and the worker keeps its heartbeat
 * fresh while it is healthy.
 */
describe('Worker (e2e)', () => {
  const heartbeatDir = mkdtempSync(join(tmpdir(), 'worker-e2e-'));
  const heartbeatPath = join(heartbeatDir, 'heartbeat');
  const originalEnv = {
    path: process.env.HEARTBEAT_PATH,
    interval: process.env.HEARTBEAT_INTERVAL_MS,
  };
  let workerClosed = false;
  let api: INestApplication;
  let worker: INestApplicationContext;
  let events: QueueEvents;
  const outcomes = new Map<
    string,
    { returnvalue?: unknown; failedReason?: string }
  >();

  beforeAll(async () => {
    process.env.HEARTBEAT_PATH = heartbeatPath;
    process.env.HEARTBEAT_INTERVAL_MS = '200';

    const apiModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    api = apiModule.createNestApplication({ rawBody: true });
    configureApp(api);
    await api.init();

    const workerModule = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    worker = await workerModule.init();

    const valkey = api.get(ConfigService).getOrThrow<ValkeyConfig>('valkey');
    events = new QueueEvents(TASK_EVENTS_QUEUE, {
      connection: workerConnection(valkey),
    });
    events.on('completed', ({ jobId, returnvalue }) =>
      outcomes.set(jobId, { returnvalue }),
    );
    events.on('failed', ({ jobId, failedReason }) =>
      outcomes.set(jobId, { failedReason }),
    );
    await events.waitUntilReady();
  });

  afterAll(async () => {
    await events.close();
    if (!workerClosed) await worker.close();
    await api.close();
    rmSync(heartbeatDir, { recursive: true, force: true });
    restoreEnv('HEARTBEAT_PATH', originalEnv.path);
    restoreEnv('HEARTBEAT_INTERVAL_MS', originalEnv.interval);
  });

  it('processes the job queued when a task is created', async () => {
    const created = await request(httpServer(api))
      .post('/tasks')
      .send({ title: 'Queued from the API' });
    expect(created.status).toBe(201);
    const taskId = (created.body as { id: string }).id;

    // The job id is the task id (see TaskEventsQueue).
    const result = (await outcomeOf(taskId)) as TaskCreatedResult;
    expect(result).toEqual({ taskId, found: true });
  });

  it('writes a fresh heartbeat while the worker is healthy', async () => {
    await waitFor(() => existsSync(heartbeatPath));
    const age = Date.now() - Number(readFileSync(heartbeatPath, 'utf8'));
    expect(age).toBeLessThan(60_000);
  });

  it('removes the heartbeat when the worker shuts down', async () => {
    await worker.close();
    workerClosed = true;
    expect(existsSync(heartbeatPath)).toBe(false);
  });

  function restoreEnv(key: string, value: string | undefined): void {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  async function waitFor(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('condition not met in time');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /**
   * Outcomes are recorded from the moment QueueEvents is ready (see beforeAll), so a
   * job that finishes before the test starts waiting is not missed.
   */
  async function outcomeOf(jobId: string): Promise<unknown> {
    await waitFor(() => outcomes.has(jobId));
    const outcome = outcomes.get(jobId);
    if (outcome?.failedReason) throw new Error(outcome.failedReason);
    return outcome?.returnvalue;
  }
});
