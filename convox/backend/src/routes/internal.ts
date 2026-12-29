import { Router, Request, Response } from 'express';
import { logger } from '../config/logger';
import { config } from '../config';
import { executeDeploy, executeHostScript, type DeployEnv } from '../services/deploy';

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

export const internalRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
internalRouter.post('/deploy', async (req: Request, res: Response) => {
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

    res.setHeader('X-Deploy-Env', env);

    try {
      logger.info({ env }, 'Starting deploy via webhook');
      const result = await executeDeploy(env);
      logger.info({ env, exitCode: result.code }, 'Deploy finished');

      const truncatedStdout = result.stdout.slice(-50000);
      const truncatedStderr = result.stderr.slice(-50000);

      if (result.code === 0) {
        res.json({
          ok: true,
          env,
          exitCode: result.code,
          stdout: truncatedStdout,
          stderr: truncatedStderr || undefined,
        });
      } else {
        res.status(502).json({
          ok: false,
          env,
          exitCode: result.code,
          error: `Deploy script exited with code ${result.code}`,
          stdout: truncatedStdout,
          stderr: truncatedStderr || undefined,
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ env, err }, 'Deploy execution failed');
      res.status(500).json({
        ok: false,
        env,
        error: `Deploy execution error: ${message}`,
      });
    }
  } catch (err: unknown) {
    logger.error({ err }, 'Deploy webhook handler error');
    res.status(500).json({ error: 'Internal server error' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
internalRouter.post('/run', async (req: Request, res: Response) => {
  try {
    if (!authenticateDeploy(req, res)) return;

    const { script, args } = req.body as { script?: string; args?: string[] };

    if (!script || typeof script !== 'string') {
      res.status(422).json({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: [{ field: 'script', message: 'Script name is required (e.g. setup-reverse-tunnel.sh)' }],
      });
      return;
    }

    if (args !== undefined && (!Array.isArray(args) || args.some((a) => typeof a !== 'string'))) {
      res.status(422).json({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: [{ field: 'args', message: 'args must be an array of strings' }],
      });
      return;
    }

    res.setHeader('X-Host-Script', script);

    try {
      logger.info({ script, args }, 'Running host script via webhook');
      const scriptArgs = args ?? [];
      // skylos: ignore[SKY-D212] executeHostScript validates script names against a fixed allowlist regex and runs execFile without a shell
      const result = await executeHostScript(script, scriptArgs);
      logger.info({ script, exitCode: result.code }, 'Host script finished');

      const truncatedStdout = result.stdout.slice(-50000);
      const truncatedStderr = result.stderr.slice(-50000);

      if (result.code === 0) {
        res.json({
          ok: true,
          script,
          exitCode: result.code,
          stdout: truncatedStdout,
          stderr: truncatedStderr || undefined,
        });
      } else {
        res.status(502).json({
          ok: false,
          script,
          exitCode: result.code,
          error: `Script exited with code ${result.code}`,
          stdout: truncatedStdout,
          stderr: truncatedStderr || undefined,
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ script, err }, 'Host script execution failed');
      res.status(500).json({
        ok: false,
        script,
        error: `Host script execution error: ${message}`,
      });
    }
  } catch (err: unknown) {
    logger.error({ err }, 'Run webhook handler error');
    res.status(500).json({ error: 'Internal server error' });
  }
});
