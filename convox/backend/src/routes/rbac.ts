import { Router, Request, Response, NextFunction } from 'express';
import { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { authMiddleware } from '../middleware/auth';
import { superAdminMiddleware, superAdminStageMiddleware } from '../middleware/admin';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { logger } from '../config/logger';
import {
  getUserRbac,
  listRolesWithPermissions,
  setRolePermission,
  setSuperAdminStage,
  WORKSPACE_ROLES,
  SUPER_ADMIN_ROLES,
} from '../services/rbac';

export const rbacRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
rbacRouter.use(authMiddleware(true));

// Workspace admins manage workspace role permissions; super admins manage platform roles.
const canManageRbac = (req: Request, res: Response, next: NextFunction): void => {
  const auth = (req as AuthenticatedRequest).auth!;
  if (auth.isSuperAdmin || auth.role === 'workspace_admin') {
    next();
    return;
  }
  res.status(403).json({ error: 'Workspace admin or super admin access required' });
};

// ── List roles with permission toggles ───────────────────────────
rbacRouter.get(
  '/roles',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  canManageRbac,
  async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = _req.app.locals.pg;
    try {
      const roles = await listRolesWithPermissions(pg);
      res.json({ roles });
    } catch (err) {
      logger.error({ err }, 'Failed to list RBAC roles');
      res.status(500).json({ error: 'Failed to list roles' });
    }
  },
);

// ── Toggle a single role permission ──────────────────────────────
rbacRouter.put(
  '/roles/:roleKey/permissions/:permissionKey',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  canManageRbac,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = req.app.locals.pg;
    const { roleKey, permissionKey } = req.params;
    const { enabled } = req.body as { enabled?: boolean };

    if (typeof enabled !== 'boolean') {
      res.status(422).json({ error: 'enabled must be a boolean' });
      return;
    }

    const allKeys = [...WORKSPACE_ROLES, ...SUPER_ADMIN_ROLES];
    if (!allKeys.includes(roleKey as (typeof allKeys)[number])) {
      res.status(400).json({ error: `Unknown role: ${roleKey}` });
      return;
    }

    // A non-super workspace admin may only toggle workspace-scope roles.
    const auth = req.auth!;
    const isPlatformRole = SUPER_ADMIN_ROLES.includes(roleKey as (typeof SUPER_ADMIN_ROLES)[number]);
    if (!auth.isSuperAdmin && isPlatformRole) {
      res.status(403).json({ error: 'Only super admins may manage platform roles' });
      return;
    }

    try {
      await setRolePermission(pg, roleKey, permissionKey, enabled);
      res.json({ roleKey, permissionKey, enabled });
    } catch (err) {
      logger.error({ err }, 'Failed to update role permission');
      res.status(500).json({ error: 'Failed to update role permission' });
    }
  },
);

// ── Super admin stage management (super admin only) ──────────────
rbacRouter.get(
  '/super-admins',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  superAdminMiddleware(),
  async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = _req.app.locals.pg;
    try {
      const { rows } = await pg.query<{
        user_id: string;
        email: string;
        display_name: string;
        stage: number;
      }>(
        `SELECT sa.user_id, u.email, u.display_name, sa.stage
         FROM super_admins sa
         JOIN users u ON u.id = sa.user_id
         ORDER BY sa.created_at ASC`,
      );
      res.json({
        superAdmins: rows.map((r) => ({
          userId: r.user_id,
          email: r.email,
          displayName: r.display_name,
          stage: r.stage,
        })),
      });
    } catch (err) {
      logger.error({ err }, 'Failed to list super admins');
      res.status(500).json({ error: 'Failed to list super admins' });
    }
  },
);

rbacRouter.put(
  '/super-admins/:userId',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  superAdminMiddleware(),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = req.app.locals.pg;
    const { userId } = req.params;
    const { stage } = req.body as { stage?: number | null };

    if (stage !== null && stage !== 1 && stage !== 2) {
      res.status(422).json({ error: 'stage must be 1, 2, or null (to revoke)' });
      return;
    }

    try {
      const exists = await pg.query('SELECT 1 FROM users WHERE id = $1', [userId]);
      if (exists.rows.length === 0) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      await setSuperAdminStage(pg, userId, stage);
      res.json({ userId, stage });
    } catch (err) {
      logger.error({ err }, 'Failed to update super admin stage');
      res.status(500).json({ error: 'Failed to update super admin stage' });
    }
  },
);

// ── Impersonation (super admin stage 1 only) ─────────────────────
rbacRouter.get(
  '/users',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  superAdminMiddleware(),
  async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = _req.app.locals.pg;
    try {
      const { rows } = await pg.query<{
        id: string;
        email: string;
        display_name: string;
        role: string;
        account_name: string | null;
        created_at: string;
        last_seen?: string | null;
      }>(
        `SELECT u.id, u.email, u.display_name, u.role, u.created_at,
                a.name AS account_name
         FROM users u
         LEFT JOIN accounts a ON a.id = u.account_id
         ORDER BY u.created_at DESC
         LIMIT 500`,
      );
      res.json({
        users: rows.map((r) => ({
          id: r.id,
          email: r.email,
          displayName: r.display_name,
          role: r.role,
          accountName: r.account_name,
          createdAt: r.created_at,
        })),
      });
    } catch (err) {
      logger.error({ err }, 'Failed to list users for impersonation');
      res.status(500).json({ error: 'Failed to list users' });
    }
  },
);

rbacRouter.post(
  '/impersonate',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  superAdminStageMiddleware(1),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = req.app.locals.pg;
    const { userId } = req.body as { userId?: string };

    if (!userId || typeof userId !== 'string') {
      res.status(422).json({ error: 'userId is required' });
      return;
    }

    try {
      const target = await pg.query<{
        id: string;
        email: string;
        account_id: string;
      }>('SELECT id, email, account_id FROM users WHERE id = $1', [userId]);

      if (target.rows.length === 0) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const targetUser = target.rows[0];
      const accountId = targetUser.account_id ?? req.auth!.accountId;

      const impersonationToken = jwt.sign(
        {
          userId: targetUser.id,
          email: targetUser.email,
          accountId,
          // Bound to the impersonating super admin for audit.
          impersonatedBy: req.auth!.userId,
          impersonatedAt: new Date().toISOString(),
        },
        config.jwt.secret,
        { expiresIn: '1h' } as jwt.SignOptions,
      );

      const rbac = await getUserRbac(pg, targetUser.id);

      logger.info(
        { superAdminId: req.auth!.userId, targetUserId: targetUser.id },
        'Super admin stage 1 impersonation started',
      );

      res.json({
        token: impersonationToken,
        impersonating: true,
        user: {
          id: targetUser.id,
          email: targetUser.email,
          role: rbac.role,
          permissions: rbac.permissions,
        },
      });
    } catch (err) {
      logger.error({ err }, 'Impersonation failed');
      res.status(500).json({ error: 'Impersonation failed' });
    }
  },
);