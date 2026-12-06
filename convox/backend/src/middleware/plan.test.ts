import { describe, it, expect, vi } from 'vitest';
import { requirePlan, requireActivePlan } from './plan';
import { AuthenticatedRequest, PlanInfo } from './types';
import { Response, NextFunction } from 'express';

function mockReq(auth?: { plan: PlanInfo }): AuthenticatedRequest {
  return {
    auth: auth ? { ...auth, userId: 'u1', userEmail: 'test@test.com', accountId: 'a1', accountName: 'Test', createdAt: '2026-01-01', nextPaymentDate: null, subscriptionCode: null } : undefined,
  } as unknown as AuthenticatedRequest;
}

function mockRes(): Response {
  const res = {} as Response;
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

describe('plan middleware', () => {
  describe('requirePlan', () => {
    it('returns 401 when not authenticated', () => {
      const middleware = requirePlan('growth');
      const req = mockReq();
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Authentication required' });
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 402 when plan is not active', () => {
      const middleware = requirePlan('growth');
      const req = mockReq({ plan: { tier: 'starter', status: 'canceled', level: 0 } });
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(402);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Subscription required' }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 402 when plan level is too low', () => {
      const middleware = requirePlan('growth', 'business');
      const req = mockReq({ plan: { tier: 'starter', status: 'active', level: 0 } });
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(402);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Plan upgrade required' }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next when plan level meets requirement', () => {
      const middleware = requirePlan('starter', 'growth');
      const req = mockReq({ plan: { tier: 'growth', status: 'active', level: 1 } });
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    it('calls next when plan exceeds requirement', () => {
      const middleware = requirePlan('growth');
      const req = mockReq({ plan: { tier: 'business', status: 'active', level: 2 } });
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
    });
  });

  describe('requireActivePlan', () => {
    it('returns 401 when not authenticated', () => {
      const middleware = requireActivePlan();
      const req = mockReq();
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 402 when plan is canceled', () => {
      const middleware = requireActivePlan();
      const req = mockReq({ plan: { tier: 'growth', status: 'canceled', level: 1 } });
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(402);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Active subscription required' }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 402 when plan is past_due', () => {
      const middleware = requireActivePlan();
      const req = mockReq({ plan: { tier: 'growth', status: 'past_due', level: 1 } });
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(402);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next when plan is active', () => {
      const middleware = requireActivePlan();
      const req = mockReq({ plan: { tier: 'starter', status: 'active', level: 0 } });
      const res = mockRes();
      const next = vi.fn();

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
    });
  });
});
