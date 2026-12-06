import { describe, it, expect, vi, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';

const mockConfig = {
  jwt: {
    secret: 'test-secret',
    expiresIn: '7d',
  },
};

vi.mock('../config', () => ({
  config: mockConfig,
}));

vi.mock('../config/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

describe('authMiddleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when no auth header is present and required=true', async () => {
    const { authMiddleware } = await import('./auth');
    const middleware = authMiddleware(true);

    const req: any = {
      headers: {},
      app: { locals: {} },
    };
    const res: any = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Authentication required' });
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next when no auth header and required=false', async () => {
    const { authMiddleware } = await import('./auth');
    const middleware = authMiddleware(false);

    const req: any = {
      headers: {},
      app: { locals: {} },
    };
    const res: any = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();

    await middleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('returns 401 for invalid JWT token when required=true', async () => {
    const { authMiddleware } = await import('./auth');
    const middleware = authMiddleware(true);

    const req: any = {
      headers: { authorization: 'Bearer invalid.token.here' },
      app: { locals: {} },
    };
    const res: any = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });

  it('bypasses invalid JWT when required=false', async () => {
    const { authMiddleware } = await import('./auth');
    const middleware = authMiddleware(false);

    const req: any = {
      headers: { authorization: 'Bearer invalid.token.here' },
      app: { locals: {} },
    };
    const res: any = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();

    await middleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('returns 401 when user/account not found in DB', async () => {
    const { authMiddleware } = await import('./auth');

    const token = jwt.sign(
      { userId: 'u1', email: 'test@test.com', accountId: 'a1' },
      'test-secret',
    );

    const mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      release: vi.fn(),
    };
    const mockPg = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      connect: vi.fn().mockResolvedValue(mockClient),
    };

    const middleware = authMiddleware(true);
    const req: any = {
      headers: { authorization: `Bearer ${token}` },
      app: { locals: { pg: mockPg } },
    };
    const res: any = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      on: vi.fn(),
    };
    const next = vi.fn();

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Account not found' });
    expect(next).not.toHaveBeenCalled();
  });

  it('sets req.auth and calls next for valid token with matching account', async () => {
    const { authMiddleware } = await import('./auth');

    const token = jwt.sign(
      { userId: 'u1', email: 'test@test.com', accountId: 'a1' },
      'test-secret',
    );

    const mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      release: vi.fn(),
    };
    const mockPg = {
      query: vi.fn().mockResolvedValue({
        rows: [
          {
            user_id: 'u1',
            user_email: 'test@test.com',
            account_id: 'a1',
            account_name: 'Test Account',
            workspace_id: null,
            plan: 'starter',
            plan_status: 'active',
            created_at: '2026-01-01T00:00:00Z',
            next_payment_date: null,
            subscription_code: null,
          },
        ],
        rowCount: 1,
      }),
      connect: vi.fn().mockResolvedValue(mockClient),
    };

    const middleware = authMiddleware(true);
    const req: any = {
      headers: { authorization: `Bearer ${token}` },
      app: { locals: { pg: mockPg } },
    };
    const res: any = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      on: vi.fn(),
    };
    const next = vi.fn();

    await middleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.auth).toBeDefined();
    expect(req.auth.accountId).toBe('a1');
    expect(req.auth.accountName).toBe('Test Account');
    expect(req.auth.plan.tier).toBe('starter');
    expect(req.auth.plan.status).toBe('active');
    expect(req.auth.plan.level).toBe(0);
    expect(req.db).toBe(mockClient);
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.anything(),
      ['app.workspace_id', null],
    );
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.anything(),
      ['app.user_id', 'u1'],
    );
    expect(res.on).toHaveBeenCalledWith('finish', expect.any(Function));
    expect(res.on).toHaveBeenCalledWith('close', expect.any(Function));
  });

  it('returns 500 on database error when required=true', async () => {
    const { authMiddleware } = await import('./auth');

    const token = jwt.sign(
      { userId: 'u1', email: 'test@test.com', accountId: 'a1' },
      'test-secret',
    );

    const mockPg = {
      query: vi.fn().mockRejectedValue(new Error('DB connection failed')),
    };

    const middleware = authMiddleware(true);
    const req: any = {
      headers: { authorization: `Bearer ${token}` },
      app: { locals: { pg: mockPg } },
    };
    const res: any = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Authentication error' });
    expect(next).not.toHaveBeenCalled();
  });
});
