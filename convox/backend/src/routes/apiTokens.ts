/**
 * Workspace API tokens — real server-side tokens (the old page generated
 * localStorage strings that authenticated nowhere).
 *
 * Tokens are `cx_<48 hex>`, stored SHA-256 hashed; the plaintext is
 * returned exactly once at creation. The auth middleware resolves cx_
 * Bearer tokens to the creator's user+account. Token management itself
 * requires a JWT session (an API token cannot mint more tokens).
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { createHash, randomBytes } from 'crypto';
import { authMiddleware } from '../middleware/auth';
import { denyIfMissingPermission } from '../middleware/permissions';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';

export const apiTokensRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
apiTokensRouter.use(authMiddleware(true), (req: AuthenticatedRequest, res: Response, next: () => void) => {
  if ((req.headers.authorization ?? '').startsWith('Bearer cx_')) {
    res.status(403).json({ error: 'API tokens cannot manage tokens — use a signed-in session.' });
    return;
  }
  next();
});

interface ApiTokenRow {
  id: string;
  name: string;
  token_prefix: string;
  last_used_at: string | null;
  created_at: string;
}

function publicToken(r: ApiTokenRow) {
  return {
    id: r.id,
    name: r.name,
    prefix: r.token_prefix,
    lastUsedAt: r.last_used_at,
    createdAt: r.created_at,
  };
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
apiTokensRouter.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query<ApiTokenRow>(
      `SELECT id, name, token_prefix, last_used_at, created_at FROM api_tokens
       WHERE account_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`,
      [req.auth!.accountId],
    );
    res.json({ tokens: rows.map(publicToken) });
  } catch (err) {
    logger.error({ err }, 'Failed to list API tokens');
    res.status(500).json({ error: 'Failed to list API tokens' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
apiTokensRouter.post('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  if (denyIfMissingPermission(req, res, 'api.manage')) return;
  const planLimits = await getPlanLimits(pg as unknown as Pool, req.auth!.plan.tier, req.auth!.accountId);
  if (!hasPlanFeature(planLimits, 'api_access')) {
    res.status(402).json({ error: 'The \'api_access\' feature is not included in your current plan. Upgrade your plan to use it.', code: 'FEATURE_NOT_INCLUDED', feature: 'api_access' });
    return;
  }
  const name = String((req.body as { name?: string } | undefined)?.name ?? 'Default token').slice(0, 160) || 'Default token';
  const plaintext = `cx_${randomBytes(24).toString('hex')}`;
  const hash = createHash('sha256').update(plaintext).digest('hex');
  try {
    const { rows } = await pg.query<ApiTokenRow>(
      `INSERT INTO api_tokens (account_id, workspace_id, name, token_hash, token_prefix, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, token_prefix, last_used_at, created_at`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null, name, hash, plaintext.slice(0, 12), req.auth!.userId],
    );
    res.status(201).json({ token: plaintext, apiToken: publicToken(rows[0]) });
  } catch (err) {
    logger.error({ err }, 'Failed to create API token');
    res.status(500).json({ error: 'Failed to create API token' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
apiTokensRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rowCount } = await pg.query(
      'UPDATE api_tokens SET revoked_at = NOW() WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL',
      [req.params.id, req.auth!.accountId],
    );
    if (rowCount === 0) {
      res.status(404).json({ error: 'Token not found' });
      return;
    }
    res.json({ revoked: true });
  } catch (err) {
    logger.error({ err }, 'Failed to revoke API token');
    res.status(500).json({ error: 'Failed to revoke API token' });
  }
});
