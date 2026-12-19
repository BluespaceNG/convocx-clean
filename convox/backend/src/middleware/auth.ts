import { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { createHash } from 'crypto';
import { Pool, PoolClient } from 'pg';
import { config } from '../config';
import { logger } from '../config/logger';
import { PlanTier, PlanStatus } from '../services/paystack';
import { getUserRbac, type UserRbac } from '../services/rbac';
import { resolveEffectiveTier } from '../services/planResolution';
import { isAllPostBundleHostname } from '../services/deploymentMode';
import { AuthenticatedRequest, AuthInfo, PLAN_LEVEL } from './types';

interface JwtPayload {
  userId: string;
  email: string;
  accountId: string;
  workspaceId?: string;
  impersonatedBy?: string;
  impersonatedAt?: string;
}

/**
 * Reset the per-session RLS GUCs and return the connection to the pool.
 * Called exactly once when the response completes (finish or close).
 */
async function resetSessionContext(client: PoolClient): Promise<void> {
  try {
    await client.query("SELECT set_config('app.workspace_id', NULL, false)");
    await client.query("SELECT set_config('app.user_id', NULL, false)");
  } finally {
    client.release();
  }
}

export function authMiddleware(required: boolean = true) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      if (required) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      next();
      return;
    }

    const token = header.slice(7);
    let payload: JwtPayload;

    // Workspace API tokens (cx_…) — hashed at rest, resolved to their
    // creator's user+account. JWT path below is unchanged.
    if (token.startsWith('cx_')) {
      const pgEarly = req.app.locals.pg as Pool;
      try {
        const tokenHash = createHash('sha256').update(token).digest('hex');
        const found = await pgEarly.query<{ id: string; created_by: string; account_id: string }>(
          'SELECT id, created_by, account_id FROM api_tokens WHERE token_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1',
          [tokenHash],
        );
        const row = found.rows[0];
        if (!row) {
          if (required) {
            res.status(401).json({ error: 'Invalid or expired token' });
            return;
          }
          next();
          return;
        }
        payload = { userId: row.created_by, email: '', accountId: row.account_id };
        void pgEarly.query(
          "UPDATE api_tokens SET last_used_at = NOW() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '1 hour')",
          [row.id],
        ).catch(() => undefined);
      } catch (err) {
        if (required) {
          logger.error({ err }, 'API token resolution failed');
          res.status(500).json({ error: 'Authentication error' });
          return;
        }
        next();
        return;
      }
    } else {
      try {
        payload = jwt.verify(token, config.jwt.secret) as JwtPayload;
      } catch (err) {
        if (required) {
          res.status(401).json({ error: 'Invalid or expired token' });
          return;
        }
        next();
        return;
      }
    }

    const pg: Pool = req.app.locals.pg;
    let auth: AuthInfo;

    try {
      const result = await pg.query<{
        user_id: string;
        user_email: string;
        account_id: string;
        account_name: string;
        workspace_id: string | null;
        plan: PlanTier;
        plan_status: PlanStatus;
        created_at: string;
        next_payment_date: string | null;
        subscription_code: string | null;
      }>(
        `SELECT u.id AS user_id, u.email AS user_email, u.status AS status,
                a.id AS account_id, a.name AS account_name,
                COALESCE(u.workspace_id, a.workspace_id) AS workspace_id,
                a.plan, a.plan_status, a.created_at,
                a.next_payment_date, a.subscription_code
         FROM users u
         JOIN accounts a ON a.id = u.account_id
         WHERE u.id = $1 AND a.id = $2`,
        [payload.userId, payload.accountId],
      );

      if (result.rows.length === 0) {
        // Multi-workspace membership: the token's account is not the user's
        // home account, but they hold an active workspace_members row in
        // that account (created via Create workspace / switch). Resolve
        // through the membership instead of rejecting.
        const memberResult = await pg.query<typeof result.rows[number]>(
          `SELECT u.id AS user_id, u.email AS user_email, u.status AS status,
                  a.id AS account_id, a.name AS account_name,
                  COALESCE(
                    (SELECT w2.id FROM workspaces w2
                     JOIN workspace_members wm2 ON wm2.workspace_id = w2.id
                     WHERE wm2.user_id = u.id AND wm2.status = 'active' AND w2.account_id = a.id
                     ORDER BY wm2.joined_at ASC NULLS LAST LIMIT 1),
                    a.workspace_id
                  ) AS workspace_id,
                  a.plan, a.plan_status, a.created_at,
                  a.next_payment_date, a.subscription_code
           FROM users u
           JOIN accounts a ON a.id = $2
           WHERE u.id = $1
             AND EXISTS (
               SELECT 1 FROM workspace_members wm
               JOIN workspaces w ON w.id = wm.workspace_id
               WHERE wm.user_id = u.id AND wm.status = 'active' AND w.account_id = a.id
             )`,
          [payload.userId, payload.accountId],
        );
        if (memberResult.rows.length > 0) {
          result.rows = memberResult.rows as never;
        }
      }
      if (result.rows.length === 0) {
        if (required) {
          res.status(401).json({ error: 'Account not found' });
          return;
        }
        next();
        return;
      }

      const row = result.rows[0];

      // Per-workspace impersonation claim: honor only when the workspace
      // belongs to this account and the user is an active member (or it is
      // the account home workspace). Anything else keeps the home workspace.
      if (payload.workspaceId && payload.workspaceId !== row.workspace_id) {
        try {
          const wsOk = await pg.query<{ id: string }>(
            `SELECT w.id FROM workspaces w
             WHERE w.id = $1 AND w.account_id = $2
               AND (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = w.id AND wm.user_id = $3 AND wm.status = 'active')
                    OR EXISTS (SELECT 1 FROM accounts a WHERE a.workspace_id = w.id AND a.id = $2))`,
            [payload.workspaceId, row.account_id, row.user_id],
          );
          if (wsOk.rows.length > 0) row.workspace_id = payload.workspaceId;
        } catch { /* keep home workspace */ }
      }

      let rbac: UserRbac = { role: 'agent', roleLabel: 'Agent', superAdminStage: null, isSuperAdmin: false, canImpersonate: false, permissions: [] };
      try {
        rbac = await getUserRbac(pg, row.user_id, row.workspace_id ?? null);
      } catch (rbacErr) {
        logger.warn({ err: rbacErr }, 'Failed to load RBAC for user; falling back to agent role');
      }

      // Unified bundle billing: linked workspaces bill via AllPost only on
      // the bundle host; standalone ConvoCX uses its local plan tier.
      const bundleHost = isAllPostBundleHostname(req.hostname || req.headers?.host);
      const effectiveTier = await resolveEffectiveTier(pg, row.account_id, row.plan, { bundle: bundleHost });

      auth = {
        userId: row.user_id,
        userEmail: row.user_email,
        accountId: row.account_id,
        accountName: row.account_name,
        workspaceId: row.workspace_id,
        plan: {
          tier: effectiveTier,
          status: row.plan_status,
          level: PLAN_LEVEL[effectiveTier] ?? 0,
        },
        createdAt: row.created_at,
        nextPaymentDate: row.next_payment_date,
        subscriptionCode: row.subscription_code,
        role: rbac.role,
        roleLabel: rbac.roleLabel,
        permissions: rbac.permissions,
        superAdminStage: rbac.superAdminStage,
        isSuperAdmin: rbac.isSuperAdmin,
        canImpersonate: rbac.canImpersonate,
        impersonatedBy: payload.impersonatedBy ?? null,
        impersonatedAt: payload.impersonatedAt ?? null,
      };
    } catch (err) {
      if (required) {
        logger.error({ err }, 'Auth middleware database error');
        res.status(500).json({ error: 'Authentication error' });
        return;
      }
      next();
      return;
    }

    // Set the per-request RLS session context. The pool is shared, so we grab a
    // dedicated client for this request: the GUCs apply to that connection only
    // and are reset (back to NULL) before the client is returned to the pool, so
    // workspace context never leaks across requests reusing the same connection.
    let client: PoolClient | null = null;
    try {
      client = await pg.connect();
      await client.query('SELECT set_config($1, $2, false)', ['app.workspace_id', auth.workspaceId]);
      await client.query('SELECT set_config($1, $2, false)', ['app.user_id', auth.userId]);
    } catch (err) {
      if (client) client.release();
      if (required) {
        logger.error({ err }, 'Failed to set RLS session context');
        res.status(500).json({ error: 'Authentication error' });
        return;
      }
      next();
      return;
    }

    req.db = client;
    req.auth = auth;

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp || !client) return;
      cleanedUp = true;
      resetSessionContext(client).catch((err) => {
        logger.warn({ err }, 'Failed to reset RLS session context');
      });
    };
    res.on('finish', cleanup);
    res.on('close', cleanup);

    next();
  };
}