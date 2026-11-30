import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { JwtAuthGuard } from '#src/auth/jwt-auth.guard.js';
import { AppModule } from '#services/api/src/app.module.js';
import { configureApp } from '#services/api/src/bootstrap.js';
import { httpServer } from './support/http-server.js';

interface TaskBody {
  id: string;
  title: string;
  done: boolean;
}

/**
 * Full write → read → update → soft-delete round trip against the real database,
 * with JwtAuthGuard stubbed out (auth itself is covered by tasks.e2e-spec.ts).
 * Exercises TypeORM end to end: writes go to `host`, plain SELECTs to
 * `readonlyHost` (same instance locally), SnakeNamingStrategy, ULID PKs, soft delete.
 */
describe('Tasks CRUD (e2e, auth stubbed)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates, reads, updates and soft-deletes a task', async () => {
    const server = httpServer(app);

    const created = await request(server)
      .post('/tasks')
      .send({ title: 'Upgrade dependencies' });
    expect(created.status).toBe(201);
    const task = created.body as TaskBody;
    expect(task).toMatchObject({ title: 'Upgrade dependencies', done: false });
    expect(task.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

    const fetched = await request(server).get(`/tasks/${task.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body).toMatchObject({ id: task.id });

    const listed = await request(server).get('/tasks?pageSize=100');
    const { items } = listed.body as { items: TaskBody[] };
    expect(items.map((t) => t.id)).toContain(task.id);

    const updated = await request(server)
      .patch(`/tasks/${task.id}`)
      .send({ done: true });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ id: task.id, done: true });

    const removed = await request(server).delete(`/tasks/${task.id}`);
    expect(removed.status).toBe(204);

    const gone = await request(server).get(`/tasks/${task.id}`);
    expect(gone.status).toBe(404);
  });

  it('rejects a body with an empty title', async () => {
    const res = await request(httpServer(app))
      .post('/tasks')
      .send({ title: '' });
    expect(res.status).toBe(400);
  });

  it('rejects properties that are not on the DTO', async () => {
    const res = await request(httpServer(app))
      .post('/tasks')
      .send({ title: 'ok', isAdmin: true });
    expect(res.status).toBe(400);
  });
});
