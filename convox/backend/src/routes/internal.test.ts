import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

const { mockExecuteDeploy, mockExecuteHostScript } = vi.hoisted(() => ({
  mockExecuteDeploy: vi.fn(),
  mockExecuteHostScript: vi.fn(),
}));

vi.mock('../services/deploy', () => ({
  executeDeploy: mockExecuteDeploy,
  executeHostScript: mockExecuteHostScript,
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

async function createApp() {
  const { internalRouter } = await import('./internal');
  const app = express();
  app.use(express.json());
  app.use('/api/internal', internalRouter);
  return app;
}

describe('POST /api/internal/deploy', () => {
  let app: Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockExecuteDeploy.mockReset();
    mockExecuteHostScript.mockReset();
    app = await createApp();
  });

  describe('authentication', () => {
    it('rejects requests without Authorization header', async () => {
      const res = await request(app)
        .post('/api/internal/deploy')
        .send({ env: 'staging' });

      expect(res.status).toBe(401);
      expect(res.body.error).toContain('Authorization');
    });

    it('rejects requests with wrong token', async () => {
      const res = await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer wrong-token')
        .send({ env: 'staging' });

      expect(res.status).toBe(403);
    });

    it('accepts requests with correct token', async () => {
      mockExecuteDeploy.mockResolvedValue({ stdout: '', stderr: '', code: 0 });

      const res = await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'staging' });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
    });
  });

  describe('validation', () => {
    it('rejects requests missing env field', async () => {
      const res = await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({});

      expect(res.status).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('rejects requests with invalid env value', async () => {
      const res = await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'invalid' });

      expect(res.status).toBe(422);
      expect(res.body.details[0].message).toContain('staging');
    });
  });

  describe('deploy execution', () => {
    it('returns ok: true on successful deploy (exit code 0)', async () => {
      mockExecuteDeploy.mockResolvedValue({ stdout: 'deploy output', stderr: '', code: 0 });

      const res = await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'production' });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.env).toBe('production');
      expect(res.body.exitCode).toBe(0);
      expect(mockExecuteDeploy).toHaveBeenCalledWith('production');
    });

    it('returns ok: false on failed deploy (non-zero exit code)', async () => {
      mockExecuteDeploy.mockResolvedValue({ stdout: '', stderr: 'something failed', code: 1 });

      const res = await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'staging' });

      expect(res.status).toBe(502);
      expect(res.body.ok).toBe(false);
      expect(res.body.exitCode).toBe(1);
    });

    it('returns 500 on exec error', async () => {
      mockExecuteDeploy.mockRejectedValue(new Error('Command not found'));

      const res = await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'staging' });

      expect(res.status).toBe(500);
      expect(res.body.error).toContain('Command not found');
    });

    it('passes staging env to executeDeploy', async () => {
      mockExecuteDeploy.mockResolvedValue({ stdout: '', stderr: '', code: 0 });

      await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'staging' });

      expect(mockExecuteDeploy).toHaveBeenCalledWith('staging');
    });

    it('passes production env to executeDeploy', async () => {
      mockExecuteDeploy.mockResolvedValue({ stdout: '', stderr: '', code: 0 });

      await request(app)
        .post('/api/internal/deploy')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ env: 'production' });

      expect(mockExecuteDeploy).toHaveBeenCalledWith('production');
    });
  });
});

describe('POST /api/internal/run', () => {
  let app: Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockExecuteHostScript.mockReset();
    app = await createApp();
  });

  describe('authentication', () => {
    it('rejects requests without Authorization header', async () => {
      const res = await request(app)
        .post('/api/internal/run')
        .send({ script: 'setup-reverse-tunnel.sh' });

      expect(res.status).toBe(401);
    });

    it('rejects requests with wrong token', async () => {
      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer wrong-token')
        .send({ script: 'setup-reverse-tunnel.sh' });

      expect(res.status).toBe(403);
    });

    it('accepts requests with correct token', async () => {
      mockExecuteHostScript.mockResolvedValue({ stdout: 'done', stderr: '', code: 0 });

      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 'setup-reverse-tunnel.sh' });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
    });
  });

  describe('validation', () => {
    it('rejects requests missing script field', async () => {
      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({});

      expect(res.status).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('rejects non-string script values', async () => {
      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 123 });

      expect(res.status).toBe(422);
    });

    it('rejects non-array args', async () => {
      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 'test.sh', args: 'not-an-array' });

      expect(res.status).toBe(422);
    });

    it('rejects args containing non-string values', async () => {
      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 'test.sh', args: ['valid', 456] });

      expect(res.status).toBe(422);
    });
  });

  describe('script execution', () => {
    it('passes script name and args to executeHostScript', async () => {
      mockExecuteHostScript.mockResolvedValue({ stdout: '', stderr: '', code: 0 });

      await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 'backup.sh', args: ['--force'] });

      expect(mockExecuteHostScript).toHaveBeenCalledWith('backup.sh', ['--force']);
    });

    it('passes empty args when not provided', async () => {
      mockExecuteHostScript.mockResolvedValue({ stdout: '', stderr: '', code: 0 });

      await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 'healthcheck.sh' });

      expect(mockExecuteHostScript).toHaveBeenCalledWith('healthcheck.sh', []);
    });

    it('returns ok: true on successful script (exit code 0)', async () => {
      mockExecuteHostScript.mockResolvedValue({ stdout: 'tunnel up', stderr: '', code: 0 });

      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 'setup-reverse-tunnel.sh', args: ['2222'] });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.script).toBe('setup-reverse-tunnel.sh');
      expect(res.body.exitCode).toBe(0);
    });

    it('returns ok: false on failed script (non-zero exit code)', async () => {
      mockExecuteHostScript.mockResolvedValue({ stdout: '', stderr: 'SSH connection failed', code: 1 });

      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 'setup-reverse-tunnel.sh' });

      expect(res.status).toBe(502);
      expect(res.body.ok).toBe(false);
      expect(res.body.exitCode).toBe(1);
    });

    it('returns 500 on exec error', async () => {
      mockExecuteHostScript.mockRejectedValue(new Error('Docker socket not available'));

      const res = await request(app)
        .post('/api/internal/run')
        .set('Authorization', 'Bearer test-secret-minimum-32-chars-long!')
        .send({ script: 'test.sh' });

      expect(res.status).toBe(500);
      expect(res.body.error).toContain('Docker socket not available');
    });
  });
});
