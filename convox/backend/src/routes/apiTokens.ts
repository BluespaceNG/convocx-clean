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
import bcrypt from 'bcryptjs';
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


/** Sensitive token mutations require the signed-in user's current password. */
async function confirmCurrentPassword(req: AuthenticatedRequest, res: Response, pg: Pool): Promise<boolean> {
  const password = String((req.body as { password?: unknown } | undefined)?.password ?? '');
  if (!password) {
    res.status(403).json({ error: 'Confirm your account password before changing API tokens.', code: 'PASSWORD_CONFIRMATION_REQUIRED' });
    return false;
  }
  const { rows } = await pg.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1 LIMIT 1', [req.auth!.userId]);
  const hash = rows[0]?.password_hash ?? '';
  let valid = false;
  try { valid = Boolean(hash) && await bcrypt.compare(password, hash); } catch { valid = false; }
  if (!valid) {
    res.status(403).json({ error: 'Password confirmation failed. Check your current password and try again.', code: 'PASSWORD_CONFIRMATION_FAILED' });
    return false;
  }
  return true;
}

interface ApiTokenRow {
  id: string;
  name: string;
  token_prefix: string;
  last_used_at: string | null;
  expires_at: string | null;
  rotated_from?: string | null;
  created_at: string;
}

function publicToken(r: ApiTokenRow) {
  return {
    id: r.id,
    name: r.name,
    prefix: r.token_prefix,
    lastUsedAt: r.last_used_at,
    expiresAt: r.expires_at ?? null,
    expired: r.expires_at ? new Date(r.expires_at).getTime() <= Date.now() : false,
    rotatedFrom: r.rotated_from ?? null,
    createdAt: r.created_at,
  };
}

/** Optional expiry in days: 0/empty = never; otherwise 1–3650 days. */
function parseExpiryDays(raw: unknown): { ok: true; days: number | null } | { ok: false } {
  if (raw === undefined || raw === null || raw === '' || raw === 0 || raw === '0') return { ok: true, days: null };
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > 3650) return { ok: false };
  return { ok: true, days };
}

function expiryDate(days: number | null): Date | null {
  return days ? new Date(Date.now() + days * 86_400_000) : null;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
apiTokensRouter.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query<ApiTokenRow>(
      `SELECT id, name, token_prefix, last_used_at, expires_at, rotated_from, created_at FROM api_tokens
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
  if (!(await confirmCurrentPassword(req, res, pg))) return;
  const body = (req.body ?? {}) as { name?: string; expiresInDays?: unknown };
  const expiry = parseExpiryDays(body.expiresInDays);
  if (!expiry.ok) {
    res.status(422).json({ error: 'expiresInDays must be a whole number from 1 to 3650, or 0 for no expiry.', code: 'TOKEN_EXPIRY_INVALID' });
    return;
  }
  const name = String(body.name ?? 'Default token').slice(0, 160) || 'Default token';
  const plaintext = `cx_${randomBytes(24).toString('hex')}`;
  const hash = createHash('sha256').update(plaintext).digest('hex');
  try {
    const { rows } = await pg.query<ApiTokenRow>(
      `INSERT INTO api_tokens (account_id, workspace_id, name, token_hash, token_prefix, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, token_prefix, last_used_at, expires_at, rotated_from, created_at`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null, name, hash, plaintext.slice(0, 12), req.auth!.userId, expiryDate(expiry.days)],
    );
    res.status(201).json({ token: plaintext, apiToken: publicToken(rows[0]) });
  } catch (err) {
    logger.error({ err }, 'Failed to create API token');
    res.status(500).json({ error: 'Failed to create API token' });
  }
});

// POST /:id/rotate — revoke the existing token and issue a replacement once.
// Expiry: optional expiresInDays in body; otherwise preserves the original
// lifetime window (no expiry stays no expiry).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
apiTokensRouter.post('/:id/rotate', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  if (denyIfMissingPermission(req, res, 'api.manage')) return;
  const planLimits = await getPlanLimits(pg as unknown as Pool, req.auth!.plan.tier, req.auth!.accountId);
  if (!hasPlanFeature(planLimits, 'api_access')) {
    res.status(402).json({ error: 'The \'api_access\' feature is not included in your current plan. Upgrade your plan to use it.', code: 'FEATURE_NOT_INCLUDED', feature: 'api_access' });
    return;
  }
  if (!(await confirmCurrentPassword(req, res, pg))) return;
  const body = (req.body ?? {}) as { expiresInDays?: unknown };
  const expiry = parseExpiryDays(body.expiresInDays);
  if (!expiry.ok) {
    res.status(422).json({ error: 'expiresInDays must be a whole number from 1 to 3650, or 0 for no expiry.', code: 'TOKEN_EXPIRY_INVALID' });
    return;
  }
  try {
    const existing = await pg.query<{ id: string; name: string; expires_at: string | null; created_at: string }>(
      `SELECT id, name, expires_at, created_at FROM api_tokens
       WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL LIMIT 1`,
      [req.params.id, req.auth!.accountId],
    );
    const old = existing.rows[0];
    if (!old) {
      res.status(404).json({ error: 'Token not found' });
      return;
    }
    let days: number | null = expiry.days;
    if (body.expiresInDays === undefined && old.expires_at) {
      const spanMs = new Date(old.expires_at).getTime() - new Date(old.created_at).getTime();
      days = Math.max(1, Math.min(3650, Math.round(spanMs / 86_400_000)));
    }
    const plaintext = `cx_${randomBytes(24).toString('hex')}`;
    const hash = createHash('sha256').update(plaintext).digest('hex');
    const revoked = await pg.query<{ id: string }>(
      'UPDATE api_tokens SET revoked_at = NOW() WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL RETURNING id',
      [old.id, req.auth!.accountId],
    );
    if (revoked.rows.length === 0) {
      res.status(404).json({ error: 'Token not found' });
      return;
    }
    const { rows } = await pg.query<ApiTokenRow>(
      `INSERT INTO api_tokens (account_id, workspace_id, name, token_hash, token_prefix, created_by, expires_at, rotated_from)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, name, token_prefix, last_used_at, expires_at, rotated_from, created_at`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null, old.name, hash, plaintext.slice(0, 12), req.auth!.userId, expiryDate(days), old.id],
    );
    res.status(201).json({ token: plaintext, apiToken: publicToken(rows[0]) });
  } catch (err) {
    logger.error({ err }, 'Failed to rotate API token');
    res.status(500).json({ error: 'Failed to rotate API token' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
apiTokensRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  if (!(await confirmCurrentPassword(req, res, pg))) return;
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
