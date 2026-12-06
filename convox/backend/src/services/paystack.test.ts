import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Pool } from 'pg';
import { createHmac } from 'crypto';

vi.mock('../config', () => ({
  config: {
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
  },
}));

vi.mock('../config/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import {
  getPlanIdent,
  verifyWebhookSignature,
  handleWebhookEvent,
  handleChargeSuccess,
  handleSubscriptionDisable,
  handleInvoiceUpdate,
  handleInvoicePaymentFailed,
} from './paystack';

function mockPool(): Pool {
  return {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  } as unknown as Pool;
}

describe('paystack service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getPlanIdent', () => {
    it('returns plan code for starter monthly', () => {
      expect(getPlanIdent('starter', 'month')).toBe('PLN_starter_monthly');
    });

    it('returns plan code for business annual', () => {
      expect(getPlanIdent('business', 'year')).toBe('PLN_business_annual');
    });

    it('throws for unknown tier', () => {
      expect(() => getPlanIdent('unknown' as any, 'month')).toThrow();
    });
  });

  describe('verifyWebhookSignature', () => {
    it('returns true for valid signature', () => {
      const payload = Buffer.from(JSON.stringify({ event: 'charge.success', data: {} }));
      const signature = createHmac('sha512', 'sk_test_mock').update(payload).digest('hex');

      expect(verifyWebhookSignature(payload, signature)).toBe(true);
    });

    it('returns false for invalid signature', () => {
      const payload = Buffer.from(JSON.stringify({ event: 'charge.success', data: {} }));
      const signature = 'invalid_signature';

      expect(verifyWebhookSignature(payload, signature)).toBe(false);
    });

    it('returns false for tampered payload', () => {
      const originalPayload = Buffer.from(JSON.stringify({ event: 'charge.success', data: { id: 1 } }));
      const signature = createHmac('sha512', 'sk_test_mock').update(originalPayload).digest('hex');
      const tamperedPayload = Buffer.from(JSON.stringify({ event: 'charge.success', data: { id: 2 } }));

      expect(verifyWebhookSignature(tamperedPayload, signature)).toBe(false);
    });
  });

  describe('handleChargeSuccess', () => {
    it('updates account with subscription details from first charge', async () => {
      const pg = mockPool();
      const event = {
        event: 'charge.success',
        data: {
          id: 12345,
          customer: { customer_code: 'CUS_abc123' },
          metadata: { account_id: 'acc-1', plan: 'growth' },
          subscription: {
            subscription_code: 'SUB_xyz789',
            next_payment_date: '2026-07-29T00:00:00.000Z',
            email_token: 'etok_def456',
          },
        },
      };

      await handleChargeSuccess(event, pg);

      expect(pg.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE accounts'),
        ['CUS_abc123', 'growth', 'SUB_xyz789', 'etok_def456', '2026-07-29T00:00:00.000Z', 'acc-1'],
      );
    });

    it('updates customer code even without subscription data', async () => {
      const pg = mockPool();
      const event = {
        event: 'charge.success',
        data: {
          id: 12345,
          customer: { customer_code: 'CUS_abc123' },
          metadata: { account_id: 'acc-1', plan: 'starter' },
        },
      };

      await handleChargeSuccess(event, pg);

      expect(pg.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE accounts'),
        ['CUS_abc123', 'acc-1'],
      );
    });

    it('skips if no account_id in metadata', async () => {
      const pg = mockPool();
      const event = {
        event: 'charge.success',
        data: {
          id: 12345,
          customer: { customer_code: 'CUS_abc123' },
          metadata: {},
        },
      };

      await handleChargeSuccess(event, pg);
      expect(pg.query).not.toHaveBeenCalled();
    });
  });

  describe('handleSubscriptionDisable', () => {
    it('marks account as canceled', async () => {
      const pg = mockPool();
      const event = {
        event: 'subscription.disable',
        data: {
          id: 67890,
          customer: { customer_code: 'CUS_abc123' },
        },
      };

      await handleSubscriptionDisable(event, pg);

      expect(pg.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE accounts'),
        ['CUS_abc123'],
      );
    });

    it('skips if no customer_code', async () => {
      const pg = mockPool();
      const event = {
        event: 'subscription.disable',
        data: { id: 67890, customer: null },
      };

      await handleSubscriptionDisable(event, pg);
      expect(pg.query).not.toHaveBeenCalled();
    });
  });

  describe('handleInvoiceUpdate', () => {
    it('updates account when invoice is paid', async () => {
      const pg = mockPool();
      const event = {
        event: 'invoice.update',
        data: {
          id: 111,
          paid: true,
          customer: { customer_code: 'CUS_abc123' },
          subscription: {
            subscription_code: 'SUB_xyz789',
            email_token: 'etok_new',
            next_payment_date: '2026-08-29T00:00:00.000Z',
          },
        },
      };

      await handleInvoiceUpdate(event, pg);

      expect(pg.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE accounts'),
        ['CUS_abc123', 'SUB_xyz789', 'etok_new', '2026-08-29T00:00:00.000Z'],
      );
    });

    it('does nothing if invoice not paid', async () => {
      const pg = mockPool();
      const event = {
        event: 'invoice.update',
        data: {
          id: 111,
          paid: false,
          customer: { customer_code: 'CUS_abc123' },
        },
      };

      await handleInvoiceUpdate(event, pg);
      expect(pg.query).not.toHaveBeenCalled();
    });
  });

  describe('handleInvoicePaymentFailed', () => {
    it('marks account as past_due on failed payment', async () => {
      const pg = mockPool();
      const event = {
        event: 'invoice.payment_failed',
        data: {
          id: 222,
          customer: { customer_code: 'CUS_abc123' },
        },
      };

      await handleInvoicePaymentFailed(event, pg);

      expect(pg.query).toHaveBeenCalledWith(
        expect.stringContaining('plan_status = \'past_due\''),
        ['CUS_abc123'],
      );
    });
  });

  describe('handleWebhookEvent', () => {
    it('routes charge.success to handler', async () => {
      const pg = mockPool();
      const event = {
        event: 'charge.success',
        data: {
          id: 1,
          customer: { customer_code: 'CUS_123' },
          metadata: { account_id: 'acc-1', plan: 'starter' },
          subscription: { subscription_code: 'SUB_1', next_payment_date: null, email_token: null },
        },
      };

      await handleWebhookEvent(event, pg);
      expect(pg.query).toHaveBeenCalled();
    });

    it('routes subscription.disable to handler', async () => {
      const pg = mockPool();
      const event = {
        event: 'subscription.disable',
        data: { id: 2, customer: { customer_code: 'CUS_123' } },
      };

      await handleWebhookEvent(event, pg);
      expect(pg.query).toHaveBeenCalled();
    });

    it('routes invoice.update to handler', async () => {
      const pg = mockPool();
      const event = {
        event: 'invoice.update',
        data: {
          id: 3,
          paid: true,
          customer: { customer_code: 'CUS_123' },
          subscription: { subscription_code: 'SUB_2', email_token: 't1', next_payment_date: null },
        },
      };

      await handleWebhookEvent(event, pg);
      expect(pg.query).toHaveBeenCalled();
    });

    it('routes invoice.payment_failed to handler', async () => {
      const pg = mockPool();
      const event = {
        event: 'invoice.payment_failed',
        data: { id: 4, customer: { customer_code: 'CUS_123' } },
      };

      await handleWebhookEvent(event, pg);
      expect(pg.query).toHaveBeenCalled();
    });

    it('ignores unhandled event types', async () => {
      const pg = mockPool();
      const event = {
        event: 'transfer.success',
        data: {},
      };

      await handleWebhookEvent(event, pg);
      expect(pg.query).not.toHaveBeenCalled();
    });
  });
});
