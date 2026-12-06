import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const { mockProxyToDeployWebhook } = vi.hoisted(() => ({
  mockProxyToDeployWebhook: vi.fn(),
}));

vi.mock('../services/deployProxy', () => ({
  proxyToDeployWebhook: mockProxyToDeployWebhook,
}));

vi.mock('../config', () => ({
  config: {
    deployWebhookSecret: 'test-secret-minimum-32-chars-long!',
    isProduction: false,
    isStaging: false,
    isDevelopment: true,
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

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: express.Request, res: express.Response, next: express.NextFunction) => next(),
}));

vi.mock('../middleware/admin', () => ({
  superAdminMiddleware: () => (req: express.Request, res: express.Response, next: express.NextFunction) => next(),
}));

async function createApp() {
  const { deployRouter } = await import('./deploy');
  const app = express();
  app.use(express.json());
  app.use('/api/deploy', deployRouter);
  return app;
}

describe('POST /api/deploy', () => {
  let app: Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockProxyToDeployWebhook.mockReset();
    app = await createApp();
  });

  describe('authentication', () => {
    it('rejects requests without Authorization header', async () => {
      const res = await request(app)
        .post('/api/deploy')
        .send({ env: 'staging' });

      expect(res.status).toBe(401);
      expect(res.body.error).toContain('Authorization');
    });

    it('rejects requests with wrong token', async () => {
      const res = await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Bearer wrong-token')
        .send({ env: 'staging' });

      expect(res.status).toBe(403);
    });

    it('rejects requests with non-Bearer auth header', async () => {
      const res = await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Basic some-token')
        .send({ env: 'staging' });

      expect(res.status).toBe(401);
    });

    it('accepts requests with correct token and proxies to webhook', async () => {
      mockProxyToDeployWebhook.mockResolvedValue({
        status: 202,
        body: { status: 'started', action: 'deploy', environment: 'staging' },
      });

      const res = await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'staging' });

      expect(res.status).toBe(202);
      expect(res.body.status).toBe('started');
    });
  });

  describe('validation', () => {
    it('rejects requests missing env field', async () => {
      const res = await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({});

      expect(res.status).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('rejects requests with invalid env value', async () => {
      const res = await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'invalid' });

      expect(res.status).toBe(422);
      expect(res.body.details[0].message).toContain('staging');
    });
  });

  describe('deploy proxy', () => {
    it('proxies to standalone webhook with staging env', async () => {
      mockProxyToDeployWebhook.mockResolvedValue({
        status: 202,
        body: { status: 'started', action: 'deploy', environment: 'staging' },
      });

      await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'staging' });

      expect(mockProxyToDeployWebhook).toHaveBeenCalledWith(
        'POST',
        'Bearer test-secret-minimum-32-chars-long!',
        JSON.stringify({ env: 'staging' }),
      );
    });

    it('proxies to standalone webhook with production env', async () => {
      mockProxyToDeployWebhook.mockResolvedValue({
        status: 202,
        body: { status: 'started', action: 'deploy', environment: 'production' },
      });

      await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'production' });

      expect(mockProxyToDeployWebhook).toHaveBeenCalledWith(
        'POST',
        'Bearer test-secret-minimum-32-chars-long!',
        JSON.stringify({ env: 'production' }),
      );
    });

    it('returns 502 when proxy fails', async () => {
      mockProxyToDeployWebhook.mockRejectedValue(new Error('Connection refused'));

      const res = await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'staging' });

      expect(res.status).toBe(502);
      expect(res.body.error).toContain('unavailable');
    });

    it('forwards the proxy response status and body', async () => {
      mockProxyToDeployWebhook.mockResolvedValue({
        status: 502,
        body: { error: 'something broke on the webhook side' },
      });

      const res = await request(app)
        .post('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'staging' });

      expect(res.status).toBe(502);
      expect(res.body.error).toBe('something broke on the webhook side');
    });
  });
});

describe('GET /api/deploy', () => {
  let app: Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockProxyToDeployWebhook.mockReset();
    app = await createApp();
  });

  describe('authentication', () => {
    it('rejects requests without Authorization header', async () => {
      const res = await request(app).get('/api/deploy');

      expect(res.status).toBe(401);
      expect(res.body.error).toContain('Authorization');
    });

    it('rejects requests with wrong token', async () => {
      const res = await request(app)
        .get('/api/deploy')
        .set('Authorization', 'Bearer wrong-token');

      expect(res.status).toBe(403);
    });
  });

  describe('state polling', () => {
    it('returns deploy state from webhook', async () => {
      mockProxyToDeployWebhook.mockResolvedValue({
        status: 200,
        body: {
          state: 'running',
          action: 'deploy',
          environment: 'staging',
          logTail: ['pulling images...'],
        },
      });

      const res = await request(app)
        .get('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!');

      expect(res.status).toBe(200);
      expect(res.body.state).toBe('running');
      expect(res.body.action).toBe('deploy');
      expect(res.body.environment).toBe('staging');
      expect(mockProxyToDeployWebhook).toHaveBeenCalledWith(
        'GET',
        'Bearer test-secret-minimum-32-chars-long!',
      );
    });

    it('returns success state from webhook', async () => {
      mockProxyToDeployWebhook.mockResolvedValue({
        status: 200,
        body: { state: 'success', action: 'deploy', environment: 'staging' },
      });

      const res = await request(app)
        .get('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!');

      expect(res.status).toBe(200);
      expect(res.body.state).toBe('success');
    });

    it('returns failed state from webhook', async () => {
      mockProxyToDeployWebhook.mockResolvedValue({
        status: 200,
        body: { state: 'failed', error: 'build error', action: 'deploy', environment: 'staging' },
      });

      const res = await request(app)
        .get('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!');

      expect(res.status).toBe(200);
      expect(res.body.state).toBe('failed');
      expect(res.body.error).toBe('build error');
    });

    it('returns 502 when proxy is unreachable', async () => {
      mockProxyToDeployWebhook.mockRejectedValue(new Error('Connection refused'));

      const res = await request(app)
        .get('/api/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!');

      expect(res.status).toBe(502);
      expect(res.body.error).toContain('unavailable');
    });
  });
});
