import { describe, it, expect, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1', accountId: 'acct-1', workspaceId: 'ws-1',
      plan: { tier: 'growth' },
    };
    next();
  },
}));
vi.mock('../services/planLimits', () => ({
  getPlanLimits: vi.fn(async () => ({ features: ['csat'] })),
  hasPlanFeature: vi.fn(() => true),
}));

async function settingsApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { workspaceSettingsRouter } = await import('./workspaceSettings');
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: queryMock };
  app.use('/api/settings/workspace', workspaceSettingsRouter);
  return app;
}

describe('workspace settings appearance', () => {
  it('rejects invalid appearance values', async () => {
    const queryMock = vi.fn();
    const app = await settingsApp(queryMock);
    const badHex = await request(app).patch('/api/settings/workspace').send({ appearance: { primaryColor: 'red' } });
    expect(badHex.status).toBe(422);
    expect(badHex.body.error).toContain('primaryColor');
    const badRadius = await request(app).patch('/api/settings/workspace').send({ appearance: { radius: 'pill' } });
    expect(badRadius.status).toBe(422);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('sanitises and stores runtime appearance overrides', async () => {
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await settingsApp(queryMock);
    const res = await request(app).patch('/api/settings/workspace').send({
      appearance: {
        primaryColor: '#112233', accentColor: '#445566', radius: 'rounded',
        density: 'compact', defaultMode: 'dark', ignored: 'drop-me',
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(true);
    const insert = queryMock.mock.calls.find((c) => String(c[0]).includes('INSERT INTO workspace_settings'));
    expect(insert).toBeTruthy();
    expect(insert![1][1]).toBe('appearance');
    expect(JSON.parse(insert![1][2])).toEqual({
      primaryColor: '#112233', accentColor: '#445566', radius: 'rounded',
      density: 'compact', defaultMode: 'dark',
    });
  });

  it('returns stored settings including appearance', async () => {
    const queryMock = vi.fn(async () => ({
      rows: [{ key: 'appearance', value: { primaryColor: '#112233', radius: 'rounded' } }],
    }));
    const app = await settingsApp(queryMock);
    const res = await request(app).get('/api/settings/workspace');
    expect(res.status).toBe(200);
    expect(res.body.appearance).toEqual({ primaryColor: '#112233', radius: 'rounded' });
  });
});
