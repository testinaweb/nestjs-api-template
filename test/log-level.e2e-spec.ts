import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { JwtAuthGuard } from '#src/auth/jwt-auth.guard.js';
import { AppModule } from '#services/api/src/app.module.js';
import { configureApp } from '#services/api/src/bootstrap.js';
import { httpServer } from './support/http-server.js';

async function bootApp(stubAuth: boolean): Promise<INestApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (stubAuth) {
    builder.overrideGuard(JwtAuthGuard).useValue({ canActivate: () => true });
  }
  const app = (await builder.compile()).createNestApplication({
    rawBody: true,
  });
  configureApp(app);
  await app.init();
  return app;
}

describe('Log level (e2e)', () => {
  describe('without a valid token', () => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await bootApp(false);
    });

    afterAll(async () => {
      await app.close();
    });

    it('rejects reading the log level', async () => {
      const res = await request(httpServer(app)).get('/log-level');
      expect(res.status).toBe(401);
    });

    it('rejects changing the log level', async () => {
      const res = await request(httpServer(app))
        .post('/log-level')
        .send({ logLevel: ['error'] });
      expect(res.status).toBe(401);
    });
  });

  describe('authenticated (guard stubbed)', () => {
    let app: INestApplication;
    let originalLevels: string[];

    beforeAll(async () => {
      app = await bootApp(true);
      const res = await request(httpServer(app)).get('/log-level');
      originalLevels = res.body as string[];
    });

    afterAll(async () => {
      await request(httpServer(app))
        .post('/log-level')
        .send({ logLevel: originalLevels });
      await app.close();
    });

    it('changes the active log level', async () => {
      const set = await request(httpServer(app))
        .post('/log-level')
        .send({ logLevel: ['warn', 'error'] });
      expect(set.status).toBe(201);

      const get = await request(httpServer(app)).get('/log-level');
      expect(get.body).toEqual(['warn', 'error']);
    });

    it('rejects unknown log levels with 400', async () => {
      const res = await request(httpServer(app))
        .post('/log-level')
        .send({ logLevel: ['loud'] });
      expect(res.status).toBe(400);
    });

    it('rejects a TTL longer than one day', async () => {
      const res = await request(httpServer(app))
        .post('/log-level')
        .send({ logLevel: ['error'], TTL: 86_401 });
      expect(res.status).toBe(400);
    });
  });
});
