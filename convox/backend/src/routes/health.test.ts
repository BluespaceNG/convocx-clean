import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const { mockPgQuery, mockPgEnd, mockRedisConnect, mockRedisPing, mockRedisQuit } = vi.hoisted(() => ({
  mockPgQuery: vi.fn(),
  mockPgEnd: vi.fn(),
  mockRedisConnect: vi.fn(),
  mockRedisPing: vi.fn(),
  mockRedisQuit: vi.fn(),
}));

vi.mock('pg', () => ({
  default: {
    Pool: vi.fn(function () {
      return { query: mockPgQuery, end: mockPgEnd };
    }),
  },
  Pool: vi.fn(function () {
    return { query: mockPgQuery, end: mockPgEnd };
  }),
}));

vi.mock('redis', () => ({
  createClient: vi.fn(() => ({
    connect: mockRedisConnect,
    ping: mockRedisPing,
    quit: mockRedisQuit,
  })),
}));

vi.mock('../config', () => ({
  config: {
    env: 'test',
    port: 3001,
    host: '0.0.0.0',
    frontendUrl: 'http://localhost:3000',
    postgres: {
      host: 'localhost',
      port: 5432,
      database: 'test',
      user: 'test',
      password: 'test',
    },
    redis: {
      host: 'localhost',
      port: 6379,
      password: '',
      url: 'redis://localhost:6379',
    },
  },
}));

import { healthRouter } from './health';

describe('health routes', () => {
  let app: Express;

  beforeEach(() => {
    vi.clearAllMocks();
    app = express();
    app.use('/api/health', healthRouter);
  });

  function mockPgHealthy() {
    mockPgQuery.mockResolvedValue({});
    mockPgEnd.mockResolvedValue(undefined);
  }

  function mockPgUnhealthy() {
    mockPgQuery.mockRejectedValue(new Error('connection refused'));
    mockPgEnd.mockResolvedValue(undefined);
  }

  function mockRedisHealthy() {
    mockRedisConnect.mockResolvedValue(undefined);
    mockRedisPing.mockResolvedValue('PONG');
    mockRedisQuit.mockResolvedValue(undefined);
  }

  function mockRedisUnhealthy() {
    mockRedisConnect.mockRejectedValue(new Error('connection refused'));
    mockRedisPing.mockResolvedValue('PONG');
    mockRedisQuit.mockResolvedValue(undefined);
  }

  function mockAllHealthy() {
    mockPgHealthy();
    mockRedisHealthy();
  }

  describe('GET /api/health', () => {
    it('returns healthy with all checks ok', async () => {
      mockAllHealthy();

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('healthy');
      expect(res.body.version).toBe('0.1.0');
      expect(res.body.checks.postgres).toBe('ok');
      expect(res.body.checks.redis).toBe('ok');
      expect(res.body.checks.inbox).toBe('ok');
    });

    it('returns degraded when postgres fails', async () => {
      mockPgUnhealthy();
      mockRedisHealthy();

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(503);
      expect(res.body.status).toBe('degraded');
      expect(res.body.checks.postgres).toBe('error');
      expect(res.body.checks.redis).toBe('ok');
      expect(res.body.checks.inbox).toBe('ok');
    });

    it('returns degraded when redis fails', async () => {
      mockPgHealthy();
      mockRedisUnhealthy();

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(503);
      expect(res.body.status).toBe('degraded');
      expect(res.body.checks.postgres).toBe('ok');
      expect(res.body.checks.redis).toBe('error');
      expect(res.body.checks.inbox).toBe('ok');
    });

    it('returns degraded when postgres and redis fail', async () => {
      mockPgUnhealthy();
      mockRedisUnhealthy();

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(503);
      expect(res.body.status).toBe('degraded');
      expect(res.body.checks.postgres).toBe('error');
      expect(res.body.checks.redis).toBe('error');
      expect(res.body.checks.inbox).toBe('ok');
    });

    it('includes uptime in response', async () => {
      mockAllHealthy();

      const res = await request(app).get('/api/health');

      expect(typeof res.body.uptime).toBe('number');
      expect(res.body.uptime).toBeGreaterThan(0);
    });
  });

  describe('GET /api/health/live', () => {
    it('returns alive status', async () => {
      const res = await request(app).get('/api/health/live');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'alive' });
    });

    it('does not depend on database or redis', async () => {
      mockPgUnhealthy();
      mockRedisUnhealthy();

      const res = await request(app).get('/api/health/live');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'alive' });
    });
  });

  describe('GET /api/health/ready', () => {
    it('returns ready when postgres and redis are healthy', async () => {
      mockPgHealthy();
      mockRedisHealthy();

      const res = await request(app).get('/api/health/ready');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ready');
    });

    it('returns not ready when postgres is unreachable', async () => {
      mockPgUnhealthy();
      mockRedisHealthy();

      const res = await request(app).get('/api/health/ready');

      expect(res.status).toBe(503);
      expect(res.body.status).toBe('not ready');
    });

    it('returns not ready when redis is unreachable', async () => {
      mockPgHealthy();
      mockRedisUnhealthy();

      const res = await request(app).get('/api/health/ready');

      expect(res.status).toBe(503);
      expect(res.body.status).toBe('not ready');
    });

    it('returns not ready when both pg and redis fail', async () => {
      mockPgUnhealthy();
      mockRedisUnhealthy();

      const res = await request(app).get('/api/health/ready');

      expect(res.status).toBe(503);
      expect(res.body.status).toBe('not ready');
    });
  });
});
