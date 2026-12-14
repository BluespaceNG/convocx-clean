import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const mockPaystackConfig = {
  paystack: {
    secretKey: 'sk_test_mock',
    plans: {
      starterMonthly: 'PLN_starter_monthly',
      starterAnnual: 'PLN_starter_annual',
      growthMonthly: 'PLN_growth_monthly',
      growthAnnual: 'PLN_growth_annual',
      businessMonthly: 'PLN_business_monthly',
      businessAnnual: 'PLN_business_annual',
    },
  },
  frontendUrl: 'http://localhost:3000',
};

vi.mock('../config', () => ({
  config: mockPaystackConfig,
}));

vi.mock('../config/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

const mockInitializeTransaction = vi.fn();
const mockDisableSubscription = vi.fn();
const mockVerifyWebhookSignature = vi.fn();
const mockHandleWebhookEvent = vi.fn();

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    req.auth = { userId: 'user-1', userEmail: 'owner@acme.test', accountId: 'acc-session', accountName: 'Session Acme', workspaceId: 'ws-1', plan: { tier: 'starter', status: 'active', level: 0 }, role: 'workspace_admin', roleLabel: 'Workspace Admin', permissions: [], superAdminStage: null, isSuperAdmin: false, canImpersonate: false, impersonatedBy: null, impersonatedAt: null, createdAt: new Date().toISOString(), nextPaymentDate: null, subscriptionCode: null };
    next();
  },
}));

vi.mock('../services/paystack', () => ({
  initializeTransaction: mockInitializeTransaction,
  disableSubscription: mockDisableSubscription,
  verifyWebhookSignature: mockVerifyWebhookSignature,
  handleWebhookEvent: mockHandleWebhookEvent,
}));

async function createApp(pgMock?: any): Promise<Express> {
  const app = express();
  app.use(
    express.json({
      verify: (req: express.Request, _res: express.Response, buf: Buffer) => {
        (req as any).rawBody = buf;
      },
    }),
  );
  app.locals.pg = pgMock || { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }) };
  const { billingRouter } = await import('./billing');
  app.use('/api/billing', billingRouter);
  return app;
}

describe('billing routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /api/billing/checkout', () => {
    it('returns 422 when required fields are missing', async () => {
      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/checkout')
        .send({});

      expect(res.status).toBe(422);
      expect(res.body.error).toBe('Validation failed');
    });

    it('returns 422 for invalid plan tier', async () => {
      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/checkout')
        .send({
          accountId: 'acc-1',
          accountName: 'Test',
          userEmail: 'test@test.com',
          plan: 'enterprise',
        });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe('Validation failed');
      const planErr = res.body.details.find((d: any) => d.field === 'plan');
      expect(planErr).toBeDefined();
      expect(planErr.message).toContain('Invalid plan');
    });

    it('defaults interval to month when not provided', async () => {
      mockInitializeTransaction.mockResolvedValue({
        url: 'https://checkout.paystack.com/test',
        reference: 'REF_test',
      });

      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/checkout')
        .send({
          accountId: 'acc-1',
          accountName: 'Test',
          userEmail: 'test@test.com',
          plan: 'growth',
        });

      expect(res.status).toBe(200);
      expect(mockInitializeTransaction).toHaveBeenCalledWith(
        expect.objectContaining({ interval: 'month' }),
      );
    });

    it('accepts annual interval', async () => {
      mockInitializeTransaction.mockResolvedValue({
        url: 'https://checkout.paystack.com/test',
        reference: 'REF_test',
      });

      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/checkout')
        .send({
          accountId: 'acc-1',
          accountName: 'Test',
          userEmail: 'test@test.com',
          plan: 'business',
          interval: 'year',
        });

      expect(res.status).toBe(200);
      expect(mockInitializeTransaction).toHaveBeenCalledWith(
        expect.objectContaining({ interval: 'year' }),
      );
    });

    it('returns 500 on paystack error', async () => {
      mockInitializeTransaction.mockRejectedValue(new Error('Paystack API error'));

      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/checkout')
        .send({
          accountId: 'acc-1',
          accountName: 'Test',
          userEmail: 'test@test.com',
          plan: 'starter',
        });

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Paystack API error');
    });
  });

  describe('POST /api/billing/cancel', () => {
    it('derives the account from the session (empty body is fine)', async () => {
      // Session account has no subscription in the mock DB -> honest 404,
      // not a validation error (BillingPage cancels with an empty body).
      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/cancel')
        .send({});

      expect(res.status).toBe(404);
    });

    it('looks up subscription from DB when only accountId provided', async () => {
      mockDisableSubscription.mockResolvedValue(undefined);
      const mockPg = {
        query: vi.fn().mockResolvedValue({
          rows: [{ subscription_code: 'SUB_xyz', email_token: 'etok_abc' }],
          rowCount: 1,
        }),
      };

      const app = await createApp(mockPg);
      const res = await request(app)
        .post('/api/billing/cancel')
        .send({ accountId: 'acc-1' });

      expect(res.status).toBe(200);
      expect(res.body.canceled).toBe(true);
      expect(mockDisableSubscription).toHaveBeenCalledWith({
        subscriptionCode: 'SUB_xyz',
        emailToken: 'etok_abc',
      });
    });

    it('returns 404 when account has no active subscription', async () => {
      const mockPg = {
        query: vi.fn().mockResolvedValue({
          rows: [{ subscription_code: null, email_token: null }],
          rowCount: 1,
        }),
      };

      const app = await createApp(mockPg);
      const res = await request(app)
        .post('/api/billing/cancel')
        .send({ accountId: 'acc-1' });

      expect(res.status).toBe(404);
      expect(res.body.error).toContain('No active subscription');
    });

    it('cancels directly with provided tokens', async () => {
      mockDisableSubscription.mockResolvedValue(undefined);

      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/cancel')
        .send({
          subscriptionCode: 'SUB_direct',
          emailToken: 'etok_direct',
        });

      expect(res.status).toBe(200);
      expect(res.body.canceled).toBe(true);
      expect(mockDisableSubscription).toHaveBeenCalledWith({
        subscriptionCode: 'SUB_direct',
        emailToken: 'etok_direct',
      });
    });

    it('returns 500 on paystack error', async () => {
      mockDisableSubscription.mockRejectedValue(new Error('Paystack cancel error'));

      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/cancel')
        .send({
          subscriptionCode: 'SUB_fail',
          emailToken: 'etok_fail',
        });

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Paystack cancel error');
    });
  });

  describe('POST /api/billing/webhook', () => {
    it('returns 400 when signature header is missing', async () => {
      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/webhook')
        .send({ event: 'charge.success', data: {} });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Missing x-paystack-signature');
    });

    it('returns 401 for invalid signature', async () => {
      mockVerifyWebhookSignature.mockReturnValue(false);

      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/webhook')
        .set('x-paystack-signature', 'invalid_sig')
        .send({ event: 'charge.success', data: {} });

      expect(res.status).toBe(401);
      expect(res.body.error).toContain('Invalid webhook signature');
    });

    it('processes valid webhook with correct signature', async () => {
      mockVerifyWebhookSignature.mockReturnValue(true);
      mockHandleWebhookEvent.mockResolvedValue(undefined);

      const app = await createApp();
      const res = await request(app)
        .post('/api/billing/webhook')
        .set('x-paystack-signature', 'valid_signature')
        .send({ event: 'charge.success', data: { id: 1 } });

      expect(res.status).toBe(200);
      expect(res.body.received).toBe(true);
      expect(mockHandleWebhookEvent).toHaveBeenCalled();
    });
  });
});

describe('billing routes — session-derived account (audit fix)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('BillingPage shape {plan, cycle: annual} checks out with session account', async () => {
    mockInitializeTransaction.mockResolvedValue({ url: 'https://checkout.paystack.com/x', reference: 'REF_x' });
    const app = await createApp();
    const res = await request(app).post('/api/billing/checkout').send({ plan: 'growth', cycle: 'annual' });
    expect(res.status).toBe(200);
    expect(res.body.authorization_url).toBe('https://checkout.paystack.com/x');
    expect(mockInitializeTransaction).toHaveBeenCalledWith(expect.objectContaining({
      accountId: 'acc-session', userEmail: 'owner@acme.test', interval: 'year',
    }));
  });

  it('ignores a foreign accountId in the body', async () => {
    mockInitializeTransaction.mockResolvedValue({ url: 'https://checkout.paystack.com/x', reference: 'REF_x' });
    const app = await createApp();
    await request(app).post('/api/billing/checkout').send({ plan: 'growth', accountId: 'acc-victim', accountName: 'Victim', userEmail: 'v@v.test' });
    expect(mockInitializeTransaction).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'acc-session' }));
  });

  it('unlimited plan returns an honest 422 (admin-provisioned)', async () => {
    const app = await createApp();
    const res = await request(app).post('/api/billing/checkout').send({ plan: 'unlimited' });
    expect(res.status).toBe(422);
    expect(mockInitializeTransaction).not.toHaveBeenCalled();
  });
});
