/**
 * Workspace management (AllPost-parity settings).
 *
 * - GET    /api/auth/workspaces          — the switcher list (a user maps to
 *                                          one workspace account in this
 *                                          schema, so it's the current one)
 * - PATCH  /api/auth/workspaces/current  — rename (workspace admin only)
 * - DELETE /api/auth/workspaces/current  — delete the workspace. Guarded:
 *                                          workspace admin only, and only
 *                                          when they are the sole member —
 *                                          a multi-member workspace must be
 *                                          emptied first (honest refusal).
 */
import { Router, Response } from 'express';
import { Pool } from 'pg';
import type { AuthenticatedRequest } from '../middleware/types';
import { authMiddleware } from '../middleware/auth';
import { logger } from '../config/logger';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { getUserRbac } from '../services/rbac';

export const workspaceManageRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
workspaceManageRouter.use(authMiddleware(true));

function generateToken(userId: string, email: string, accountId: string): string {
  return jwt.sign({ userId, email, accountId }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn,
  } as jwt.SignOptions);
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
workspaceManageRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const pg: Pool = req.app.locals.pg;
  try {
    const { rows } = await pg.query<{ id: string; name: string; role: string; workspace_id: string | null; created_at: string }>(
      `SELECT a.id, a.name,
              COALESCE(wm.role_key, 'workspace_admin') AS role,
              w.id AS workspace_id, a.created_at::text AS created_at
       FROM accounts a
       LEFT JOIN workspaces w ON w.id = a.workspace_id
       LEFT JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = $1 AND wm.status = 'active'
       WHERE a.id = (SELECT account_id FROM users WHERE id = $1)
          OR wm.user_id IS NOT NULL
       ORDER BY a.created_at ASC`,
      [req.auth!.userId],
    );
    res.json({
      workspaces: rows.map((w) => ({
        id: w.id,
        workspaceId: w.workspace_id,
        name: w.name,
        role: w.role,
        current: w.id === req.auth!.accountId,
      })),
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list workspaces');
    res.status(500).json({ error: 'Failed to list workspaces' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
workspaceManageRouter.patch('/current', async (req: AuthenticatedRequest, res: Response) => {
  const pg: Pool = req.app.locals.pg;
  const { name, avatar } = req.body as { name?: string; avatar?: string | null };
  // Avatar (optional): a resized data URL from the client, stored on the
  // account row. Null removes it.
  let avatarUrl: string | null | undefined;
  if (avatar !== undefined) {
    if (avatar === null || avatar === '') {
      avatarUrl = null;
    } else if (typeof avatar === 'string' && avatar.startsWith('data:image/') && avatar.length <= 1_500_000) {
      avatarUrl = avatar;
    } else {
      res.status(422).json({ error: 'Avatar must be an image data URL up to ~1.5MB (the client resizes to 256px)' });
      return;
    }
  }
  const trimmed = (name ?? '').trim();
  if (!trimmed || trimmed.length > 160) {
    res.status(422).json({ error: 'Workspace name is required (max 160 chars)' });
    return;
  }
  const rbac = await getUserRbac(pg, req.auth!.userId);
  const isAdmin = rbac.isSuperAdmin || ['workspace_admin', 'super_admin_s1', 'super_admin_s2'].includes(rbac.role);
  if (!isAdmin) {
    res.status(403).json({ error: 'Only workspace admins can rename the workspace' });
    return;
  }
  try {
    const { rows } = await pg.query<{ id: string; name: string; avatar_url: string | null }>(
      avatarUrl === undefined
        ? 'UPDATE accounts SET name = $2, updated_at = NOW() WHERE id = $1 RETURNING id, name, avatar_url'
        : 'UPDATE accounts SET name = $2, avatar_url = $3, updated_at = NOW() WHERE id = $1 RETURNING id, name, avatar_url',
      avatarUrl === undefined
        ? [req.auth!.accountId, trimmed]
        : [req.auth!.accountId, trimmed, avatarUrl],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    logger.info({ workspaceId: rows[0].id, name: trimmed, avatar: avatarUrl !== undefined }, 'Workspace updated');
    // Fresh token so the JWT accountName claim reflects the rename.
    const token = generateToken(req.auth!.userId, req.auth!.userEmail || '', req.auth!.accountId);
    res.json({ workspace: { id: rows[0].id, name: rows[0].name, avatarUrl: rows[0].avatar_url }, token });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to rename workspace');
    res.status(500).json({ error: 'Failed to rename workspace' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
workspaceManageRouter.delete('/current', async (req: AuthenticatedRequest, res: Response) => {
  const pg: Pool = req.app.locals.pg;
  const rbac = await getUserRbac(pg, req.auth!.userId);
  const isAdmin = rbac.isSuperAdmin || ['workspace_admin', 'super_admin_s1', 'super_admin_s2'].includes(rbac.role);
  if (!isAdmin) {
    res.status(403).json({ error: 'Only workspace admins can delete the workspace' });
    return;
  }
  const client = await pg.connect();
  try {
    await client.query('BEGIN');
    const memberResult = await client.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM users WHERE account_id = $1',
      [req.auth!.accountId],
    );
    const members = memberResult.rows[0]?.count ?? 0;
    if (members > 1) {
      await client.query('ROLLBACK');
      res.status(422).json({
        error: `This workspace still has ${members} members. Remove the other members first — deleting a shared workspace would delete their access.`,
        code: 'WORKSPACE_NOT_EMPTY',
      });
      return;
    }
    const accountId = req.auth!.accountId;
    // Workspace-scoped data cleanup (account_id is the tenant key on most tables).
    for (const sql of [
      'DELETE FROM webhook_deliveries WHERE webhook_id IN (SELECT id FROM outgoing_webhooks WHERE account_id = $1)',
      'DELETE FROM outgoing_webhooks WHERE account_id = $1',
      'DELETE FROM campaigns WHERE account_id = $1',
      'DELETE FROM message_templates WHERE account_id = $1',
      'DELETE FROM messages WHERE workspace_id IN (SELECT id FROM workspaces WHERE account_id = $1) OR conversation_id IN (SELECT id FROM conversations WHERE account_id = $1)',
      'DELETE FROM conversation_labels WHERE conversation_id IN (SELECT id FROM conversations WHERE account_id = $1)',
      'DELETE FROM conversations WHERE account_id = $1',
      'DELETE FROM channels WHERE account_id = $1',
      'DELETE FROM labels WHERE workspace_id IN (SELECT id FROM workspaces WHERE account_id = $1)',
      'DELETE FROM workspaces WHERE account_id = $1',
      'DELETE FROM accounts WHERE id = $1',
    ]) {
      await client.query(sql, [accountId]);
    }
    // Detach the (sole) member so they land on the workspace-create flow.
    await client.query('UPDATE users SET account_id = NULL, workspace_id = NULL WHERE account_id = $1', [accountId]);
    await client.query('COMMIT');
    logger.info({ accountId, userId: req.auth!.userId }, 'Workspace deleted');
    res.json({ deleted: true });
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error({ err }, 'Failed to delete workspace');
    res.status(500).json({ error: 'Failed to delete workspace' });
  } finally {
    client.release();
  }
});
