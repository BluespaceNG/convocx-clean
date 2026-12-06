import { Router, Request, Response } from 'express';
import { config } from '../config';
// LEGAL: native health only - external provider removed.

export const healthRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
healthRouter.get('/', async (_req: Request, res: Response) => {
  const checks: Record<string, string> = {};

  try {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({
      host: config.postgres.host,
      port: config.postgres.port,
      database: config.postgres.database,
      user: config.postgres.user,
      password: config.postgres.password,
      connectionTimeoutMillis: 3000,
    });
    await pool.query('SELECT 1');
    await pool.end();
    checks.postgres = 'ok';
  } catch {
    checks.postgres = 'error';
  }

  try {
    const { createClient } = await import('redis');
    const redis = createClient({
      url: config.redis.url,
      socket: { connectTimeout: 3000 },
    });
    await redis.connect();
    await redis.ping();
    await redis.quit();
    checks.redis = 'ok';
  } catch {
    checks.redis = 'error';
  }

  checks.inbox = 'ok'; // native inbox has no external dependency

  const healthy = Object.values(checks).every((v) => v === 'ok');

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'healthy' : 'degraded',
    version: '0.1.0',
    uptime: process.uptime(),
    checks,
  });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
healthRouter.get('/live', (_req: Request, res: Response) => {
  res.json({ status: 'alive' });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
healthRouter.get('/ready', async (_req: Request, res: Response) => {
  try {
    const pool = new (await import('pg')).Pool({
      host: config.postgres.host,
      port: config.postgres.port,
      database: config.postgres.database,
      user: config.postgres.user,
      password: config.postgres.password,
      connectionTimeoutMillis: 3000,
    });
    await pool.query('SELECT 1');
    await pool.end();

    const { createClient } = await import('redis');
    const redis = createClient({
      url: config.redis.url,
      socket: { connectTimeout: 3000 },
    });
    await redis.connect();
    await redis.ping();
    await redis.quit();

    res.json({ status: 'ready' });
  } catch {
    res.status(503).json({ status: 'not ready' });
  }
});
