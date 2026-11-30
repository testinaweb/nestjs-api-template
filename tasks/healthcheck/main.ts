import { heartbeatProblem } from './heartbeat-check';

/**
 * Container health check for services without an HTTP server (queue workers):
 * exit 0 when the heartbeat written by `HeartbeatService` is fresh, 1 otherwise.
 *
 * Runs as its own short-lived `node` process (Docker `HEALTHCHECK` / ECS task
 * `healthCheck`), so a hung event loop in the worker cannot block it. Kept free of
 * Nest, config and network access so it can never be the thing that hangs.
 */
const path = process.env.HEARTBEAT_PATH ?? '/tmp/heartbeat';
const staleMs = Number(process.env.HEARTBEAT_STALE_MS ?? 60_000);

const problem = heartbeatProblem(path, staleMs, Date.now());
if (problem) {
  console.error(`UNHEALTHY: ${problem}`);
  process.exit(1);
}
