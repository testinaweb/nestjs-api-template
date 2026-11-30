import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '#services/api/src/app.module.js';
import { configureApp } from '#services/api/src/bootstrap.js';
import { httpServer } from './support/http-server.js';

interface OpenApiDocument {
  openapi: string;
  paths: Record<string, unknown>;
}

/**
 * Locks in the cross-cutting HTTP setup from configureApp() — the parts most
 * likely to silently change on a framework/middleware upgrade.
 */
describe('configureApp (e2e)', () => {
  let app: INestApplication;
  const originalSwaggerFlag = process.env.SWAGGER_ENABLED;

  beforeAll(async () => {
    // Force the docs on regardless of the surrounding env (CI turns them off).
    process.env.SWAGGER_ENABLED = 'true';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalSwaggerFlag === undefined) delete process.env.SWAGGER_ENABLED;
    else process.env.SWAGGER_ENABLED = originalSwaggerFlag;
  });

  it('sets helmet security headers', async () => {
    const res = await request(httpServer(app)).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('serves an OpenAPI document that includes the app routes', async () => {
    const res = await request(httpServer(app)).get('/docs-json');
    expect(res.status).toBe(200);
    const doc = res.body as OpenApiDocument;
    expect(doc.openapi).toMatch(/^3\./);
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/tasks', '/tasks/{id}']),
    );
  });

  it('gzips responses above the compression threshold', async () => {
    const res = await request(httpServer(app))
      .get('/docs-json')
      .set('accept-encoding', 'gzip');
    expect(res.headers['content-encoding']).toBe('gzip');
  });
});
