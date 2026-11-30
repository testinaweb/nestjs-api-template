import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '#src/config/config.module.js';
import { DatabaseModule } from '#src/database/database.module.js';
import { TaskEntity } from '#src/entities/task.entity.js';
import { heartbeatProviders } from '#src/health/heartbeat/heartbeat.service.js';
import { LoggerModule } from '#src/logger/logger.module.js';
import { TaskEventsWorker } from './task-events.worker.js';

/**
 * Root module of the worker service. Each worker class (a `QueueWorker` subclass)
 * consumes one queue; list it in `providers` and in `heartbeatProviders(...)` so the
 * container health check turns red when it stops consuming.
 */
@Module({
  imports: [
    ConfigModule,
    LoggerModule,
    DatabaseModule,
    TypeOrmModule.forFeature([TaskEntity]),
  ],
  providers: [TaskEventsWorker, ...heartbeatProviders(TaskEventsWorker)],
})
export class WorkerModule {}
