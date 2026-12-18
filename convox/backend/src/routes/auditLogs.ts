import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import type { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';

export const auditLogsRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
auditLogsRouter.use(authMiddleware(true));
auditLogsRouter.use(moduleGate('audit'));

const ADMIN_ROLES = new Set(['workspace_admin', 'super_admin_s1', 'super_admin_s2']);

// GET /api/audit-logs?search=&action=&limit=&offset= — admin workspace audit trail.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
auditLogsRouter.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  if (!ADMIN_ROLES.has(auth.role)) {
    res.status(403).json({ error: 'Admin access required to view audit logs' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const action = typeof req.query.action === 'string' ? req.query.action.trim() : '';
  const limit = Math.max(1, Math.min(250, parseInt(String(req.query.limit ?? '100'), 10) || 100));
  const offset = Math.max(0, parseInt(String(req.query.offset ?? '0'), 10) || 0);
  try {
    const params: unknown[] = [auth.accountId, auth.workspaceId ?? null, search, action, limit, offset];
    const { rows } = await pg.query(
      `SELECT id, actor_user_id, actor_email, actor_role, impersonated_by, action, entity_type, entity_id,
              summary, metadata, ip_address, created_at
       FROM audit_logs
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND ($3::text = '' OR action ILIKE '%' || $3 || '%' OR COALESCE(actor_email, '') ILIKE '%' || $3 || '%'
              OR COALESCE(summary, '') ILIKE '%' || $3 || '%' OR COALESCE(entity_id, '') ILIKE '%' || $3 || '%')
         AND ($4::text = '' OR action = $4)
       ORDER BY created_at DESC
       LIMIT $5 OFFSET $6`,
      params,
    );
    const countRes = await pg.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM audit_logs
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND ($3::text = '' OR action ILIKE '%' || $3 || '%' OR COALESCE(actor_email, '') ILIKE '%' || $3 || '%'
              OR COALESCE(summary, '') ILIKE '%' || $3 || '%' OR COALESCE(entity_id, '') ILIKE '%' || $3 || '%')
         AND ($4::text = '' OR action = $4)`,
      [auth.accountId, auth.workspaceId ?? null, search, action],
    );
    const actionsRes = await pg.query<{ action: string }>(
      `SELECT DISTINCT action FROM audit_logs
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       ORDER BY action ASC LIMIT 200`,
      [auth.accountId, auth.workspaceId ?? null],
    );
    res.json({
      logs: rows.map((row) => ({
        ...row,
        metadata: typeof row.metadata === 'string' ? (() => { try { return JSON.parse(row.metadata); } catch { return {}; } })() : row.metadata,
      })),
      total: countRes.rows[0]?.total ?? 0,
      actions: actionsRes.rows.map((r) => r.action),
      limit,
      offset,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load audit logs');
    res.status(500).json({ error: 'Failed to load audit logs' });
  }
});
