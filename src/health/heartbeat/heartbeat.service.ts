import { rm, writeFile } from 'node:fs/promises';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type Provider,
  type Type,
} from '@nestjs/common';
import { errorMessage } from '#src/common/error-message.js';

/** Anything that can tell the heartbeat it is unhealthy (e.g. a `QueueWorker`). */
export interface HeartbeatCheck {
  /** A human-readable reason when unhealthy, or null when healthy. */
  problem(): Promise<string | null>;
}

export const HEARTBEAT_CHECKS = Symbol('HEARTBEAT_CHECKS');

export const DEFAULT_HEARTBEAT_PATH = '/tmp/heartbeat';
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;

/**
 * Liveness for processes with no HTTP server (queue workers, long-running loops).
 *
 * Every interval it runs the registered checks and, only if all pass, writes the
 * current timestamp to `HEARTBEAT_PATH`. `tasks/healthcheck` — a separate `node`
 * process run by Docker/ECS as the container health check — fails when that file is
 * stale. A hung event loop can't answer an in-process probe, but it also can't write
 * the file, so an out-of-process check catches it.
 *
 * Register it with `heartbeatProviders(MyWorker, ...)` in the service's root module.
 */
@Injectable()
export class HeartbeatService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(HeartbeatService.name);
  private readonly path = process.env.HEARTBEAT_PATH ?? DEFAULT_HEARTBEAT_PATH;
  private readonly intervalMs = Number(
    process.env.HEARTBEAT_INTERVAL_MS ?? DEFAULT_HEARTBEAT_INTERVAL_MS,
  );
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    @Inject(HEARTBEAT_CHECKS) private readonly checks: HeartbeatCheck[],
  ) {}

  onApplicationBootstrap(): void {
    void this.beat();
    this.timer = setInterval(() => void this.beat(), this.intervalMs);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    // A stopped process must not look alive to the next health probe.
    await rm(this.path, { force: true });
  }

  /** Writes the heartbeat when every check passes. Never throws. */
  async beat(): Promise<boolean> {
    try {
      const problems = await Promise.all(this.checks.map((c) => c.problem()));
      const problem = problems.find((p) => p !== null);
      if (problem) {
        this.logger.warn(`Unhealthy, skipping heartbeat: ${problem}`);
        return false;
      }
      // A beat already in flight at shutdown must not recreate the file.
      if (this.stopped) return false;
      await writeFile(this.path, String(Date.now()));
      return true;
    } catch (error) {
      this.logger.error(`Heartbeat failed: ${errorMessage(error)}`);
      return false;
    }
  }
}

/** Providers for a service's root module: the heartbeat plus the checks it runs. */
export function heartbeatProviders(
  ...checks: Type<HeartbeatCheck>[]
): Provider[] {
  return [
    HeartbeatService,
    {
      provide: HEARTBEAT_CHECKS,
      inject: checks,
      useFactory: (...instances: HeartbeatCheck[]) => instances,
    },
  ];
}
