import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import type { Pool } from 'pg';

vi.mock('../config', () => ({
  config: {
    jwt: {
      secret: 'test-jwt-secret',
      expiresIn: '7d',
    },
  },
}));

vi.mock('../config/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

type MockQuery = ReturnType<typeof vi.fn>;

function createClientMock(queryMock: MockQuery) {
  return {
    query: queryMock,
    release: vi.fn(),
  };
}

function createPoolMock(overrides?: { query?: MockQuery; connect?: () => ReturnType<typeof createClientMock> }): Pool {
  return {
    query: overrides?.query ?? vi.fn(),
    connect: overrides?.connect ?? vi.fn(),
    end: vi.fn(),
    on: vi.fn(),
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
    options: {},
    version: '16',
  } as unknown as Pool;
}

async function createApp(pgMock?: Pool): Promise<Express> {
  const { authRouter } = await import('../routes/auth');
  const app = express();
  app.use(express.json());
  app.locals.pg = pgMock ?? createPoolMock();
  app.use('/api/auth', authRouter);
  return app;
}

describe('Rate limiting', () => {
  describe('POST /api/auth/register (3 req/min)', () => {
    let app: Express;
    let clientQueryMock: MockQuery;

    beforeEach(async () => {
      vi.clearAllMocks();
      clientQueryMock = vi.fn();
      app = await createApp(createPoolMock({
        connect: vi.fn().mockResolvedValue(createClientMock(clientQueryMock)),
      }));
    });

    it('applies rate limit with 3 req/min and returns 429 when exceeded', async () => {
      clientQueryMock.mockResolvedValue({ rows: [] });

      for (let i = 0; i < 3; i++) {
        const res = await request(app)
          .post('/api/auth/register')
          .send({ accountName: 'TestCo', email: `r${i}@test.com`, password: 'password123' });

        expect(res.status).not.toBe(429);
        expect(res.headers['ratelimit-policy']).toBeDefined();
        expect(res.headers['ratelimit-limit']).toBeDefined();
      }

      const res = await request(app)
        .post('/api/auth/register')
        .send({ accountName: 'TestCo', email: 'exceeded@test.com', password: 'password123' });

      expect(res.status).toBe(429);
      expect(res.body.error).toContain('Too many registration attempts');
    });
  });

  describe('POST /api/auth/login (5 req/min)', () => {
    let app: Express;
    let clientQueryMock: MockQuery;

    beforeEach(async () => {
      vi.clearAllMocks();
      clientQueryMock = vi.fn();
      app = await createApp(createPoolMock({
        connect: vi.fn().mockResolvedValue(createClientMock(clientQueryMock)),
      }));
    });

    it('applies rate limit with 5 req/min, includes headers, and returns 429 when exceeded', async () => {
      clientQueryMock.mockResolvedValue({ rows: [] });

      for (let i = 0; i < 5; i++) {
        const res = await request(app)
          .post('/api/auth/login')
          .send({ email: `r${i}@test.com`, password: 'password123' });

        expect(res.status).not.toBe(429);
        expect(res.headers['ratelimit-policy']).toBeDefined();
        expect(res.headers['ratelimit-limit']).toBeDefined();
      }

      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'exceeded@test.com', password: 'password123' });

      expect(res.status).toBe(429);
      expect(res.body.error).toContain('Too many login attempts');
    });
  });

  describe('GET /api/auth/me', () => {
    let app: Express;

    beforeEach(async () => {
      vi.clearAllMocks();
      app = await createApp(createPoolMock({
        connect: vi.fn().mockResolvedValue(createClientMock(vi.fn())),
      }));
    });

    it('returns 401 without dedicated route-level rate limit headers (auth middleware gates)', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
    });
  });
});
