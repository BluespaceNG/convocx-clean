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

async function createApp() {
  const { webhooksRouter } = await import('./webhooks');
  const app = express();
  app.use(express.json());
  app.use('/api/webhooks', webhooksRouter);
  return app;
}

describe('POST /api/webhooks/portal', () => {
  let app: Express;

  beforeEach(async () => {
    app = await createApp();
  });

  it('returns 410 Gone — external provider removed', async () => {
    const res = await request(app)
      .post('/api/webhooks/portal')
      .send({ event: 'message_created', account: { id: 1 } });

    expect(res.status).toBe(410);
    expect(res.body.code).toBe('PROVIDER_REMOVED');
  });

  it('returns 410 for any payload', async () => {
    const res = await request(app).post('/api/webhooks/portal').send({});

    expect(res.status).toBe(410);
    expect(res.body.error).toContain('removed');
  });
});

describe('POST /api/webhooks/portal — legacy kill-switch (B-3.2)', () => {
  it('410s every legacy shape: events, pings, empty bodies', async () => {
    const app = await createApp();
    for (const payload of [
      { event: 'message_created' },
      { event: 'ping' },
      {},
      { completely: 'unrelated' },
    ]) {
      const res = await request(app).post('/api/webhooks/portal').send(payload);
      expect(res.status).toBe(410);
      expect(res.body.code).toBe('PROVIDER_REMOVED');
    }
  });
});
