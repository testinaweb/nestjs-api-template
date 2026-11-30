import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { heartbeatProblem } from './heartbeat-check';

describe('heartbeatProblem', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heartbeat-'));
  const path = join(dir, 'heartbeat');
  const now = 1_000_000;

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('is healthy when the heartbeat is fresh', () => {
    writeFileSync(path, String(now - 1_000));
    expect(heartbeatProblem(path, 60_000, now)).toBeNull();
  });

  it('is healthy right at the staleness limit', () => {
    writeFileSync(path, String(now - 60_000));
    expect(heartbeatProblem(path, 60_000, now)).toBeNull();
  });

  it('is unhealthy once the heartbeat is older than the limit', () => {
    writeFileSync(path, String(now - 60_001));
    expect(heartbeatProblem(path, 60_000, now)).toMatch(/60001 ms old/);
  });

  it('is unhealthy when the file holds no timestamp', () => {
    writeFileSync(path, 'not-a-number');
    expect(heartbeatProblem(path, 60_000, now)).toMatch(/not a timestamp/);
  });

  it('is unhealthy when the file is empty', () => {
    writeFileSync(path, '');
    expect(heartbeatProblem(path, 60_000, now)).toMatch(/not a timestamp/);
  });

  it('is unhealthy when the file does not exist', () => {
    expect(heartbeatProblem(join(dir, 'missing'), 60_000, now)).toMatch(
      /unreadable/,
    );
  });
});
