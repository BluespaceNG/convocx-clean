import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import type { Pool } from 'pg';

vi.mock('../config', () => ({
  config: {
    jwt: { secret: 'test-secret', expiresIn: '7d' },
    frontendUrl: 'http://localhost:3000',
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

const mockAuthMiddleware = vi.fn();
vi.mock('../middleware/auth', () => ({
  authMiddleware: () => mockAuthMiddleware,
}));

vi.mock('uuid', () => ({
  v4: vi.fn(() => 'mock-uuid-1234'),
}));

type MockQuery = ReturnType<typeof vi.fn>;

function createPoolMock(overrides?: { query?: MockQuery }): Pool {
  return {
    query: overrides?.query ?? vi.fn(),
    connect: vi.fn(),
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
  const { teamRouter } = await import('./team');
  const app = express();
  app.use(express.json());
  app.locals.pg = pgMock ?? createPoolMock();
  app.use('/api/team', teamRouter);
  return app;
}

function injectAuth(app: Express) {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1',
      userEmail: 'test@example.com',
      accountId: 'acct-1',
      accountName: 'TestCo',
      plan: { tier: 'business', status: 'active', level: 2 },
      createdAt: '2025-01-01T00:00:00Z',
      nextPaymentDate: null,
      subscriptionCode: null,
    };
    next();
  });
}

function injectAuthStarter(app: Express) {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1',
      userEmail: 'test@example.com',
      accountId: 'acct-1',
      accountName: 'TestCo',
      plan: { tier: 'starter', status: 'active', level: 0 },
      createdAt: '2025-01-01T00:00:00Z',
      nextPaymentDate: null,
      subscriptionCode: null,
    };
    next();
  });
}

describe('POST /api/team/invite - validation', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 422 when email is missing', async () => {
    const res = await request(app)
      .post('/api/team/invite')
      .send({ role: 'agent' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details).toBeDefined();
    expect(res.body.details.some((d: any) => d.field === 'email')).toBe(true);
  });

  it('returns 422 when email is invalid', async () => {
    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'not-an-email' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'email')).toBe(true);
  });

  it('returns 422 when role is not a valid enum value', async () => {
    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'invitee@test.com', role: 'superadmin' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'role')).toBe(true);
  });
});

describe('POST /api/team/join - validation', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns 422 when token is missing', async () => {
    const res = await request(app)
      .post('/api/team/join')
      .send({ password: 'password123' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'token')).toBe(true);
  });

  it('returns 422 when token is not a valid UUID', async () => {
    const res = await request(app)
      .post('/api/team/join')
      .send({ token: 'not-a-uuid', password: 'password123' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'token')).toBe(true);
  });

  it('returns 422 when password is missing', async () => {
    const res = await request(app)
      .post('/api/team/join')
      .send({ token: '550e8400-e29b-41d4-a716-446655440000' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.field === 'password')).toBe(true);
  });

  it('returns 422 when password is shorter than 8 characters', async () => {
    const res = await request(app)
      .post('/api/team/join')
      .send({ token: '550e8400-e29b-41d4-a716-446655440000', password: 'short' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.some((d: any) => d.message.toLowerCase().includes('at least 8'))).toBe(true);
  });
});

describe('POST /api/team/invite - valid', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('passes validation for valid invite payload', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'invitee@test.com', role: 'agent' });

    expect(res.status).not.toBe(422);
  });

  it('passes validation for invite without role (defaults to agent)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'invitee@test.com' });

    expect(res.status).not.toBe(422);
  });

  it('returns 201 with invite response on success', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'invitee@test.com', role: 'agent' });

    expect(res.status).toBe(201);
    expect(res.body.invite).toBeDefined();
    expect(res.body.invite.email).toBe('invitee@test.com');
    expect(res.body.invite.role).toBe('agent');
    expect(res.body.invite.inviteLink).toContain('token=mock-uuid-1234');
  });

  it('returns 402 when plan user limit is reached', async () => {
    injectAuthStarter(app);
    queryMock
      .mockResolvedValueOnce({ rows: [{}] }) // plan-limits lookup (DB override absent → defaults)
      .mockResolvedValueOnce({ rows: [{ limits_override: {}, ai_credits_grant: 0 }] }) // account override lookup
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] });

    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'invitee@test.com', role: 'agent' });

    expect(res.status).toBe(402);
    expect(res.body.error).toContain('Upgrade to add more team members');
  });

  it('returns 409 when user email already exists', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'existing-user' }] });

    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'existing@test.com', role: 'agent' });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('A user with this email already exists');
  });

  it('returns 409 when active invite already exists for email', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'existing-invite' }] });

    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'invited@test.com', role: 'agent' });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('An active invite already exists for this email');
  });

  it('returns 500 on database error', async () => {
    queryMock.mockRejectedValue(new Error('connection lost'));

    const res = await request(app)
      .post('/api/team/invite')
      .send({ email: 'invitee@test.com', role: 'agent' });

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to create invite');
  });
});

describe('POST /api/team/join - valid', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('passes validation for valid join payload', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/team/join')
      .send({ token: '550e8400-e29b-41d4-a716-446655440000', password: 'password123' });

    expect(res.status).not.toBe(422);
  });

  it('passes validation for valid join payload with displayName', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/team/join')
      .send({
        token: '550e8400-e29b-41d4-a716-446655440000',
        password: 'password123',
        displayName: 'Test User',
      });

    expect(res.status).not.toBe(422);
  });

  it('returns 404 when invite token is not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/team/join')
      .send({ token: '550e8400-e29b-41d4-a716-446655440000', password: 'password123' });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Invalid or expired invite link');
  });

  it('returns 410 when invite is expired', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    queryMock.mockResolvedValueOnce({
      rows: [{
        id: 'inv-1',
        account_id: 'acct-1',
        email: 'invitee@test.com',
        role: 'agent',
        expires_at: twoHoursAgo,
      }],
    });

    const res = await request(app)
      .post('/api/team/join')
      .send({ token: '550e8400-e29b-41d4-a716-446655440000', password: 'password123' });

    expect(res.status).toBe(410);
    expect(res.body.error).toBe('This invite has expired');
  });

  it('returns 201 and auth token on successful join', async () => {
    const futureDate = new Date(Date.now() + 86400000).toISOString();
    queryMock
      .mockResolvedValueOnce({
        rows: [{
          id: 'inv-1',
          account_id: 'acct-1',
          email: 'invitee@test.com',
          role: 'agent',
          expires_at: futureDate,
        }],
      })
      .mockResolvedValueOnce({ rows: [{ id: 'new-user-id', email: 'invitee@test.com' }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post('/api/team/join')
      .send({ token: '550e8400-e29b-41d4-a716-446655440000', password: 'password123' });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.email).toBe('invitee@test.com');
    expect(res.body.user.role).toBe('agent');
  });

  it('returns 409 on duplicate email (unique constraint)', async () => {
    const futureDate = new Date(Date.now() + 86400000).toISOString();
    const duplicateError = Object.assign(new Error('duplicate key'), { code: '23505' });
    queryMock
      .mockResolvedValueOnce({
        rows: [{
          id: 'inv-1',
          account_id: 'acct-1',
          email: 'invitee@test.com',
          role: 'agent',
          expires_at: futureDate,
        }],
      })
      .mockRejectedValue(duplicateError);

    const res = await request(app)
      .post('/api/team/join')
      .send({ token: '550e8400-e29b-41d4-a716-446655440000', password: 'password123' });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('A user with this email already exists');
  });
});

describe('GET /api/team/members', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns team members list', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 'user-1',
          email: 'admin@test.com',
          display_name: 'Admin',
          role: 'admin',
          avatar_url: null,
          created_at: '2025-01-01T00:00:00Z',
        },
        {
          id: 'user-2',
          email: 'agent@test.com',
          display_name: 'Agent',
          role: 'agent',
          avatar_url: 'https://example.com/avatar.png',
          created_at: '2025-02-01T00:00:00Z',
        },
      ],
    });

    const res = await request(app).get('/api/team/members');

    expect(res.status).toBe(200);
    expect(res.body.members).toHaveLength(2);
    expect(res.body.members[0].email).toBe('admin@test.com');
    expect(res.body.members[1].displayName).toBe('Agent');
    expect(res.body.members[1].avatarUrl).toBe('https://example.com/avatar.png');
  });

  it('returns empty members array when no members exist', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).get('/api/team/members');

    expect(res.status).toBe(200);
    expect(res.body.members).toEqual([]);
  });

  it('returns 500 on database error', async () => {
    queryMock.mockRejectedValue(new Error('connection lost'));

    const res = await request(app).get('/api/team/members');

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to fetch team members');
  });
});

describe('GET /api/team/invites', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns pending invites list', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 'inv-1',
          email: 'pending@test.com',
          role: 'agent',
          token: 'uuid-1',
          expires_at: '2025-06-01T00:00:00Z',
          accepted_at: null,
          created_at: '2025-05-25T00:00:00Z',
        },
      ],
    });

    const res = await request(app).get('/api/team/invites');

    expect(res.status).toBe(200);
    expect(res.body.invites).toHaveLength(1);
    expect(res.body.invites[0].email).toBe('pending@test.com');
    expect(res.body.invites[0].role).toBe('agent');
    expect(res.body.invites[0].acceptedAt).toBeNull();
  });

  it('returns 500 on database error', async () => {
    queryMock.mockRejectedValue(new Error('connection lost'));

    const res = await request(app).get('/api/team/invites');

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to fetch invites');
  });
});

describe('GET /api/team/join/:token', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns invite details for valid token', async () => {
    const futureDate = new Date(Date.now() + 86400000).toISOString();
    queryMock.mockResolvedValueOnce({
      rows: [{
        account_name: 'TestCo',
        email: 'invitee@test.com',
        role: 'agent',
        expires_at: futureDate,
      }],
    });

    const res = await request(app)
      .get('/api/team/join/550e8400-e29b-41d4-a716-446655440000');

    expect(res.status).toBe(200);
    expect(res.body.accountName).toBe('TestCo');
    expect(res.body.email).toBe('invitee@test.com');
    expect(res.body.role).toBe('agent');
  });

  it('returns 404 when token is not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .get('/api/team/join/550e8400-e29b-41d4-a716-446655440000');

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Invalid or expired invite link');
  });

  it('returns 410 when invite is expired', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    queryMock.mockResolvedValueOnce({
      rows: [{
        account_name: 'TestCo',
        email: 'invitee@test.com',
        role: 'agent',
        expires_at: twoHoursAgo,
      }],
    });

    const res = await request(app)
      .get('/api/team/join/550e8400-e29b-41d4-a716-446655440000');

    expect(res.status).toBe(410);
    expect(res.body.error).toBe('This invite has expired');
  });
});

describe('DELETE /api/team/invites/:inviteId', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns deleted true on successful deletion', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 'inv-1' }] });

    const res = await request(app).delete('/api/team/invites/inv-1');

    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(true);
  });

  it('returns 404 when invite not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).delete('/api/team/invites/nonexistent');

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Invite not found');
  });

  it('returns 500 on database error', async () => {
    queryMock.mockRejectedValue(new Error('connection lost'));

    const res = await request(app).delete('/api/team/invites/inv-1');

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to delete invite');
  });
});

describe('DELETE /api/team/members/:userId', () => {
  let app: Express;
  let queryMock: MockQuery;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    app = await createApp(createPoolMock({ query: queryMock }));
    injectAuth(app);
  });

  it('returns removed true on successful removal', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 'other-user' }] });

    const res = await request(app).delete('/api/team/members/other-user');

    expect(res.status).toBe(200);
    expect(res.body.removed).toBe(true);
  });

  it('returns 400 when attempting to remove self', async () => {
    const res = await request(app).delete('/api/team/members/user-1');

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('You cannot remove yourself');
  });

  it('returns 404 when team member not found', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).delete('/api/team/members/nonexistent');

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Team member not found');
  });

  it('returns 500 on database error', async () => {
    queryMock.mockRejectedValue(new Error('connection lost'));

    const res = await request(app).delete('/api/team/members/other-user');

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to remove team member');
  });
});
