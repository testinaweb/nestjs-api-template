import { readFileSync } from 'node:fs';

/**
 * Why the heartbeat at `path` means the process is dead, or null when it is fresh.
 * Pure apart from reading the file, so it is unit-testable without a process.
 */
export function heartbeatProblem(
  path: string,
  staleMs: number,
  now: number,
): string | null {
  let content: string;
  try {
    content = readFileSync(path, 'utf8').trim();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return `heartbeat unreadable at ${path}: ${reason}`;
  }
  const writtenAt = Number(content);
  if (content === '' || !Number.isFinite(writtenAt)) {
    return `heartbeat at ${path} is not a timestamp`;
  }
  const age = now - writtenAt;
  return age > staleMs
    ? `heartbeat is ${age} ms old (limit ${staleMs} ms)`
    : null;
}
