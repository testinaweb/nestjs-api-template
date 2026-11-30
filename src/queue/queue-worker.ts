import {
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Worker, type Job } from 'bullmq';
import type { ValkeyConfig } from '#src/config/configuration.js';
import type { HeartbeatCheck } from '#src/health/heartbeat/heartbeat.service.js';
import { errorMessage } from '#src/common/error-message.js';
import { workerConnection } from './bullmq.js';

export interface QueueWorkerOptions {
  /** The BullMQ queue this worker consumes. */
  queue: string;
  /** Jobs processed in parallel by this process. */
  concurrency: number;
  /**
   * A job still running after this long ends the process (exit 1), so the
   * orchestrator restarts the task and BullMQ hands the job out again. Guards against
   * a hung job silently holding a concurrency slot forever.
   */
  jobTimeoutMs: number;
}

/**
 * Base class for every queue consumer: extend it, call `super(config, options)`, and
 * implement `process()`. It owns the BullMQ `Worker` lifecycle (start on bootstrap,
 * graceful close on shutdown), the per-job watchdog, retry-vs-final failure handling,
 * and `problem()` for the heartbeat liveness check.
 *
 * `process()` must be safe to run more than once for the same job — retries and
 * stalled-job recovery both re-run it. Throw to retry; throw BullMQ's
 * `UnrecoverableError` to fail at once without retrying.
 */
export abstract class QueueWorker<TData, TResult = unknown>
  implements OnApplicationBootstrap, OnApplicationShutdown, HeartbeatCheck
{
  protected readonly logger: Logger;
  private worker?: Worker<TData, TResult>;

  protected constructor(
    private readonly config: ConfigService,
    private readonly options: QueueWorkerOptions,
  ) {
    this.logger = new Logger(`${new.target.name}:${options.queue}`);
  }

  /** Does the job. Its return value becomes the job's `returnvalue`. */
  protected abstract process(job: Job<TData, TResult>): Promise<TResult>;

  /**
   * Called once a job has used up all its attempts (not after each failed attempt).
   * Override to record the failure where people will see it (a DB status, an alert).
   */
  protected onGaveUp(job: Job<TData, TResult>, error: Error): Promise<void> {
    this.logger.error(
      `Job ${job.id} gave up after ${job.attemptsMade} attempt(s): ${error.message}`,
    );
    return Promise.resolve();
  }

  onApplicationBootstrap(): void {
    const { queue, concurrency } = this.options;
    this.worker = new Worker<TData, TResult>(
      queue,
      (job) => this.runWithWatchdog(job),
      {
        connection: workerConnection(
          this.config.getOrThrow<ValkeyConfig>('valkey'),
        ),
        concurrency,
      },
    );
    this.worker.on(
      'failed',
      (job, error) => void this.handleFailed(job, error),
    );
    this.worker.on('error', (error) =>
      this.logger.warn(`Worker error: ${error.message}`),
    );
    this.logger.log(`Consuming queue ${queue} (concurrency ${concurrency})`);
  }

  async onApplicationShutdown(): Promise<void> {
    // Waits for in-flight jobs to finish before closing the connection.
    await this.worker?.close();
  }

  /** Why this worker is unhealthy, or null when it is consuming normally. */
  async problem(): Promise<string | null> {
    if (!this.worker?.isRunning()) return 'the worker is not running';
    const client = await this.worker.getBackend().client;
    return client.status === 'ready' ? null : `Valkey is ${client.status}`;
  }

  /** Overridable so tests can observe the watchdog without killing the runner. */
  protected exitProcess(): void {
    process.exit(1);
  }

  private async runWithWatchdog(job: Job<TData, TResult>): Promise<TResult> {
    const { jobTimeoutMs } = this.options;
    const watchdog = setTimeout(() => {
      this.logger.error(
        `Job ${job.id} ran past ${jobTimeoutMs} ms: exiting so the task restarts`,
      );
      this.exitProcess();
    }, jobTimeoutMs);
    try {
      return await this.process(job);
    } catch (error) {
      this.logger.warn(
        `Job ${job.id} attempt ${job.attemptsMade + 1} failed: ${errorMessage(error)}`,
      );
      throw error;
    } finally {
      clearTimeout(watchdog);
    }
  }

  /** BullMQ emits `failed` after every attempt; only the last one is final. */
  private async handleFailed(
    job: Job<TData, TResult> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    try {
      if ((await job.getState()) !== 'failed') return;
      await this.onGaveUp(job, error);
    } catch (recordError) {
      this.logger.error(
        `Could not handle the final failure of job ${job.id}: ${errorMessage(recordError)}`,
      );
    }
  }
}
