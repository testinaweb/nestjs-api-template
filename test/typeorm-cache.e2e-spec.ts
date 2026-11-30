import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { loadConfiguration } from '#src/config/configuration.js';
import { SnakeNamingStrategy } from '#src/database/snake-naming.strategy.js';
import { TaskEntity } from '#src/entities/task.entity.js';

/**
 * No Nest ConfigModule here to read .env for us. Jest sandboxes `process.env`, so
 * `process.loadEnvFile()` wouldn't reach it — copy the values in by hand. Real env
 * vars (CI) win over the file.
 */
function loadDotEnv(): void {
  if (!existsSync('.env')) return;
  const fileVars = parseEnv(readFileSync('.env', 'utf8'));
  for (const [key, value] of Object.entries(fileVars)) {
    process.env[key] ??= value;
  }
}

/**
 * TypeORM's Redis query-result cache is off by default, but must keep working with
 * our ioredis major: typeorm@1 only lists ioredis ^5 as a peer, and package.json's
 * `overrides` pins it to ours. This proves cache write → hit → invalidation end to
 * end against the real Valkey, so a future ioredis/TypeORM bump can't silently
 * break it.
 *
 * Uses Valkey logical DB 1 — TypeORM's `clear()` runs FLUSHDB, which must never
 * touch DB 0 where BullMQ queues and app keys live.
 */
describe('TypeORM query cache on ioredis (e2e)', () => {
  const CACHE_DB = 1;
  const cacheId = `typeorm-cache-e2e-${Date.now()}`;
  const title = `cache-probe-${Date.now()}`;
  let dataSource: DataSource;
  let valkey: Redis;

  beforeAll(async () => {
    loadDotEnv();
    const { postgres: pg, valkey: vk } = await loadConfiguration();
    dataSource = new DataSource({
      type: 'postgres',
      host: pg.host,
      port: pg.port,
      username: pg.username,
      password: pg.password,
      database: pg.database,
      entities: [TaskEntity],
      namingStrategy: new SnakeNamingStrategy(),
      cache: {
        type: 'ioredis',
        options: { host: vk.host, port: vk.port, db: CACHE_DB },
      },
    });
    await dataSource.initialize();
    valkey = new Redis({ host: vk.host, port: vk.port, db: CACHE_DB });
  });

  afterAll(async () => {
    await dataSource.getRepository(TaskEntity).softDelete({ title });
    await dataSource.queryResultCache?.remove([cacheId]);
    await dataSource.destroy();
    await valkey.quit();
  });

  it('serves a cached result until the cache entry is removed', async () => {
    const repo = dataSource.getRepository(TaskEntity);
    const cachedFind = () =>
      repo.find({
        where: { title },
        cache: { id: cacheId, milliseconds: 60_000 },
      });

    expect(await cachedFind()).toHaveLength(0);
    expect(await valkey.exists(cacheId)).toBe(1);

    await repo.save(repo.create({ title }));
    expect(await cachedFind()).toHaveLength(0);

    await dataSource.queryResultCache?.remove([cacheId]);
    expect(await cachedFind()).toHaveLength(1);
  });
});
