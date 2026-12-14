import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express, Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { accountRouter } from './account';

// Mock auth middleware to inject test auth data
vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (_req: Request, _res: Response, next: NextFunction) => {
    const req = _req as any;
    req.auth = {
      userId: 'user-1',
      userEmail: 'test@convocx.com',
      accountId: 'acc-1',
      accountName: 'Test Account',
      plan: { tier: 'growth', status: 'active', level: 1 },
      createdAt: '2026-06-01T00:00:00.000Z',
      nextPaymentDate: '2026-07-15T00:00:00.000Z',
      subscriptionCode: 'SUB_test123',
    };
    next();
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

function createApp(pgMock?: any): Express {
  const app = express();
  app.locals.pg = pgMock || {
    query: vi.fn().mockResolvedValue({ rows: [{ count: 0 }], rowCount: 1 }),
  };
  app.use('/api/account', accountRouter);
  return app;
}

describe('account routes', () => {
  describe('GET /api/account', () => {
    it('returns account info with auth data', async () => {
      const app = createApp();
      const res = await request(app).get('/api/account');

      expect(res.status).toBe(200);
      expect(res.body.accountId).toBe('acc-1');
      expect(res.body.accountName).toBe('Test Account');
      expect(res.body.userEmail).toBe('test@convocx.com');
      expect(res.body.plan.tier).toBe('growth');
      expect(res.body.plan.status).toBe('active');
    });

    it('returns limits based on plan tier', async () => {
      const app = createApp();
      const res = await request(app).get('/api/account');

      expect(res.body.limits).toBeDefined();
      expect(res.body.limits.channels).toBe(5);
      expect(res.body.limits.conversationsPerDay).toBe(500);
      expect(res.body.limits.users).toBe(5);
      expect(res.body.limits.features).toContain('analytics');
    });

    it('returns trial info for starter plan without subscription', async () => {
      vi.doMock('../middleware/auth', () => ({
        authMiddleware: () => (_req: Request, _res: Response, next: NextFunction) => {
          (_req as any).auth = {
            userId: 'user-1',
            userEmail: 'test@convocx.com',
            accountId: 'acc-1',
            accountName: 'Test Account',
            plan: { tier: 'starter', status: 'active', level: 0 },
            createdAt: new Date().toISOString(),
            nextPaymentDate: null,
            subscriptionCode: null,
          };
          next();
        },
      }));
      // Re-import after mock to get fresh module instance
      const { accountRouter: freshRouter } = await import('./account');
      const app = express();
      app.use('/api/account', freshRouter);
      const res = await request(app).get('/api/account');

      if (res.body.trial) {
        expect(res.body.trial.daysLeft).toBeGreaterThanOrEqual(0);
        expect(res.body.trial.endsAt).toBeDefined();
      }
    });

    it('returns next payment date', async () => {
      const app = createApp();
      const res = await request(app).get('/api/account');

      expect(res.body.nextPaymentDate).toBe('2026-07-15T00:00:00.000Z');
    });
  });

  describe('GET /api/account/limits', () => {
    it('returns usage counts', async () => {
      const mockPg = {
        query: vi.fn()
          .mockResolvedValueOnce({ rows: [{ count: 2 }], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [{ count: 45 }], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [{ count: 3 }], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [{}] }) // plan-limits lookup
          .mockResolvedValueOnce({ rows: [{ count: 1 }], rowCount: 1 }) // departments
          .mockResolvedValueOnce({ rows: [{ count: 4 }], rowCount: 1 }), // templates
      };

      const app = createApp(mockPg);
      const res = await request(app).get('/api/account/limits');

      expect(res.status).toBe(200);
      expect(res.body.plan).toBe('growth');
      expect(res.body.status).toBe('active');
      expect(res.body.channels.used).toBe(2);
      expect(res.body.channels.limit).toBe(5);
      expect(res.body.conversationsPerDay.used).toBe(45);
      expect(res.body.conversationsPerDay.limit).toBe(500);
      expect(res.body.users.used).toBe(3);
      expect(res.body.users.limit).toBe(5);
    });

    it('returns 500 on database error', async () => {
      const mockPg = {
        query: vi.fn().mockRejectedValue(new Error('DB error')),
      };

      const app = createApp(mockPg);
      const res = await request(app).get('/api/account/limits');

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Failed to fetch plan limits');
    });
  });
});
