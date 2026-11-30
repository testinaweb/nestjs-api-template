import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HeartbeatService, type HeartbeatCheck } from './heartbeat.service.js';

function check(problem: string | null): HeartbeatCheck {
  return { problem: () => Promise.resolve(problem) };
}

describe('HeartbeatService', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heartbeat-svc-'));
  const path = join(dir, 'heartbeat');
  const originalPath = process.env.HEARTBEAT_PATH;

  beforeAll(() => {
    process.env.HEARTBEAT_PATH = path;
  });

  afterEach(() => rmSync(path, { force: true }));

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    if (originalPath === undefined) delete process.env.HEARTBEAT_PATH;
    else process.env.HEARTBEAT_PATH = originalPath;
  });

  it('writes the current time when every check passes', async () => {
    const before = Date.now();
    const service = new HeartbeatService([check(null), check(null)]);

    await expect(service.beat()).resolves.toBe(true);
    expect(Number(readFileSync(path, 'utf8'))).toBeGreaterThanOrEqual(before);
  });

  it('skips the heartbeat when any check reports a problem', async () => {
    const service = new HeartbeatService([check(null), check('Valkey is end')]);

    await expect(service.beat()).resolves.toBe(false);
    expect(existsSync(path)).toBe(false);
  });

  it('skips the heartbeat when a check throws, instead of throwing', async () => {
    const failing: HeartbeatCheck = {
      problem: () => Promise.reject(new Error('boom')),
    };
    const service = new HeartbeatService([failing]);

    await expect(service.beat()).resolves.toBe(false);
    expect(existsSync(path)).toBe(false);
  });

  it('does not write after shutdown, even for a beat already in flight', async () => {
    const service = new HeartbeatService([check(null)]);
    await service.onApplicationShutdown();

    await expect(service.beat()).resolves.toBe(false);
    expect(existsSync(path)).toBe(false);
  });

  it('removes the heartbeat on shutdown so a stopped process looks dead', async () => {
    const service = new HeartbeatService([check(null)]);
    await service.beat();

    await service.onApplicationShutdown();
    expect(existsSync(path)).toBe(false);
  });
});
