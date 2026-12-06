import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

async function createApp(): Promise<Express> {
  const { errorsRouter } = await import('./errors');
  const app = express();
  app.use(express.json());
  app.use('/api/errors', errorsRouter);
  return app;
}

describe('errors router — client error ingestion (FR-10.1 / CON-835)', () => {
  let app: Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await createApp();
  });

  it('accepts a client error report and returns 204', async () => {
    const res = await request(app)
      .post('/api/errors/client')
      .send({ message: 'boom', type: 'error', url: 'https://app.convocx.com/inbox' });

    expect(res.status).toBe(204);
  });

  it('rejects reports without a message', async () => {
    const res = await request(app).post('/api/errors/client').send({ type: 'error' });

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('accepts unhandled-rejection payloads', async () => {
    const res = await request(app)
      .post('/api/errors/client')
      .send({ message: 'async fail', type: 'unhandledrejection', stack: 'Error: async fail\n at <anonymous>' });

    expect(res.status).toBe(204);
  });

  it('rate-limits excessive reports (30/min)', async () => {
    const payload = { message: 'spam', type: 'error' };
    for (let i = 0; i < 30; i += 1) {
      await request(app).post('/api/errors/client').send(payload);
    }
    const res = await request(app).post('/api/errors/client').send(payload);
    expect(res.status).toBe(429);
  });
});