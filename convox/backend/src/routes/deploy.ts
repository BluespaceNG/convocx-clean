import { Router, Request, Response } from 'express';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync } from 'fs';
import { authMiddleware } from '../middleware/auth';
import { superAdminMiddleware } from '../middleware/admin';
import type { DeployEnv } from '../services/deploy';
import { proxyToDeployWebhook } from '../services/deployProxy';
import { config } from '../config';
import { logger } from '../config/logger';
import type { AuthenticatedRequest } from '../middleware/types';

const execAsync = promisify(execFile);

export const deployRouter: Router = Router();

const VALID_ENVS = ['staging', 'production'] as const;

function isValidEnv(env: string): env is DeployEnv {
  return VALID_ENVS.includes(env as DeployEnv);
}

function authenticateDeploy(req: Request, res: Response): boolean {
  if (!config.deployWebhookSecret) {
    res.status(501).json({ error: 'Deploy webhook is not configured' });
    return false;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid Authorization header' });
    return false;
  }

  const token = authHeader.slice(7);
  if (token !== config.deployWebhookSecret) {
    res.status(403).json({ error: 'Invalid deploy token' });
    return false;
  }

  return true;
}

const DOCKER_PATH = '/usr/bin/docker';
const DOCKER_SOCKET = '/var/run/docker.sock';
const COMPOSE_DIR = '/opt/convox';

function hasDocker(): boolean {
  return existsSync(DOCKER_SOCKET) && existsSync(DOCKER_PATH);
}

async function runDocker(args: string[], env?: Record<string, string>): Promise<{ stdout: string; stderr: string }> {
  const opts: Record<string, unknown> = {
    timeout: 300000,
    maxBuffer: 10 * 1024 * 1024,
    cwd: COMPOSE_DIR,
    env: { ...process.env, ...env, DOCKER_HOST: 'unix:///var/run/docker.sock' },
  };

  try {
    const result = await execAsync(DOCKER_PATH, args, opts);
    return { stdout: result.stdout, stderr: result.stderr };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      stdout: e.stdout || '',
      stderr: `${e.message}\n${e.stderr || ''}`,
    };
  }
}

// POST / — Deploy webhook triggered by CI.
// Proxied to the standalone deploy-webhook service so deploys survive
// container restarts (docker compose up -d would kill a synchronous handler).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
deployRouter.post('/', async (req: Request, res: Response) => {
  try {
    if (!authenticateDeploy(req, res)) return;

    const { env } = req.body as { env?: string };

    if (!env || !isValidEnv(env)) {
      res.status(422).json({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: [{ field: 'env', message: `Must be one of: ${VALID_ENVS.join(', ')}` }],
      });
      return;
    }

    logger.info({ env }, 'Proxying deploy webhook to standalone service');

    try {
      const authHeader = `Bearer ${config.deployWebhookSecret}`;
      const body = JSON.stringify(req.body);
      // skylos: ignore[SKY-D216] deployProxy targets a constant internal Docker host (convox-deploy-webhook:3999); no request-controlled destination
      const result = await proxyToDeployWebhook('POST', authHeader, body);
      res.status(result.status).json(result.body);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ env, err }, 'Deploy webhook proxy failed');
      res.status(502).json({ error: `Deploy webhook service unavailable: ${message}` });
    }
  } catch (err: unknown) {
    logger.error({ err }, 'Deploy webhook handler error');
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET / — Poll deploy status.
// Proxied to the standalone deploy-webhook service which manages async state.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
deployRouter.get('/', async (req: Request, res: Response) => {
  try {
    if (!authenticateDeploy(req, res)) return;

    try {
      const authHeader = `Bearer ${config.deployWebhookSecret}`;
      // skylos: ignore[SKY-D216] deployProxy targets a constant internal Docker host (convox-deploy-webhook:3999); no request-controlled destination
      const result = await proxyToDeployWebhook('GET', authHeader);
      res.status(result.status).json(result.body);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ err }, 'Deploy webhook proxy failed');
      res.status(502).json({ error: `Deploy webhook service unavailable: ${message}` });
    }
  } catch (err: unknown) {
    logger.error({ err }, 'Deploy polling handler error');
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /status — super admin only
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
deployRouter.get('/status', authMiddleware(true), superAdminMiddleware(), async (_req: AuthenticatedRequest, res: Response) => {
  if (!hasDocker()) {
    res.json({ ready: false, reason: 'Docker socket not available' });
    return;
  }

  try {
    const { stdout } = await runDocker([
      'compose', '-f', 'docker-compose.prod.yml', 'ps', '--format', 'json',
    ]);
    const lines = stdout.trim().split('\n').filter(Boolean);
    const containers = lines.map((l: string) => JSON.parse(l));
    res.json({
      ready: true,
      containers: containers.map((c: Record<string, string>) => ({
        name: c.Name,
        status: c.Status,
        image: c.Image,
      })),
    });
  } catch (err) {
    res.status(500).json({ ready: false, error: String(err) });
  }
});

// POST /redeploy — super admin only
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
deployRouter.post('/redeploy', authMiddleware(true), superAdminMiddleware(), async (_req: AuthenticatedRequest, res: Response) => {
  if (!hasDocker()) {
    res.status(500).json({ status: 'error', message: 'Docker socket not available on this instance' });
    return;
  }

  const env = process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging'
    ? process.env.NODE_ENV
    : 'staging';

  const envFile = env === 'production' ? 'docker/.env.production' : 'docker/.env.staging';
  const composeArgs = env === 'staging'
    ? ['-f', 'docker-compose.prod.yml', '-f', 'docker-compose.staging.yml']
    : ['-f', 'docker-compose.prod.yml'];

  const steps: { step: string; status: string; output?: string }[] = [];

  try {
    const { stdout: pull } = await runDocker([
      'compose', '--env-file', envFile,
      ...composeArgs,
      'pull', 'backend', 'frontend',
    ]);
    steps.push({ step: 'pull', status: 'ok', output: pull });
  } catch (err) {
    steps.push({ step: 'pull', status: 'error', output: String(err) });
    res.status(500).json({ status: 'deploy_failed', env, steps });
    return;
  }

  try {
    const { stdout: up } = await runDocker([
      'compose', '--env-file', envFile,
      ...composeArgs,
      'up', '-d', '--remove-orphans', 'backend', 'frontend',
    ]);
    steps.push({ step: 'deploy', status: 'ok', output: up });
  } catch (err) {
    steps.push({ step: 'deploy', status: 'error', output: String(err) });
    res.status(500).json({ status: 'deploy_failed', env, steps });
    return;
  }

  try {
    const { stdout: sha } = await runDocker([
      'inspect', 'ghcr.io/bluespaceng/convocx/convox:main-backend',
      '--format', '{{index .Config.Labels "org.opencontainers.image.revision"}}',
    ]);
    const shortSha = sha.trim().substring(0, 7);
    steps.push({ step: 'sha', status: 'ok', output: shortSha || 'unknown' });
  } catch {
    steps.push({ step: 'sha', status: 'warn', output: 'could not determine SHA' });
  }

  res.json({ status: 'deployed', env, steps });
});
