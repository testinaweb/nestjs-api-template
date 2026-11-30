import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { CustomLogger } from '#src/logger/custom-logger.service.js';
import { WorkerModule } from './worker.module.js';

/**
 * Queue worker: a Nest application context with no HTTP server. Liveness is the
 * heartbeat file checked by `tasks/healthcheck` (see README "Workers").
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    bufferLogs: true,
  });
  app.useLogger(app.get(CustomLogger));
  app.enableShutdownHooks();
}

void bootstrap();
