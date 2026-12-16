import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { validate } from '../validation';
import { ensureDefaultWorkspace } from '../services/workspaceProvision';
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
  createCustomRole,
  updateCustomRole,
  deleteCustomRole,
  roleExists,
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

    // Any known role (system or custom workspace role) may be toggled.
    const roleInfo = await pg.query<{ scope: string; is_system: boolean }>(
      'SELECT scope, is_system FROM roles WHERE key = $1 LIMIT 1',
      [roleKey],
    ).catch(() => ({ rows: [] as Array<{ scope: string; is_system: boolean }> }));
    if (!roleInfo.rows[0]) {
      res.status(400).json({ error: `Unknown role: ${roleKey}` });
      return;
    }

    // A non-super workspace admin may only toggle workspace-scope roles.
    const auth = req.auth!;
    const roleScope = roleInfo.rows[0].scope;
    const isPlatformRole = roleScope !== 'workspace' || SUPER_ADMIN_ROLES.includes(roleKey as (typeof SUPER_ADMIN_ROLES)[number]);
    if (!auth.isSuperAdmin && isPlatformRole) {
      res.status(403).json({ error: 'Only super admins may manage platform roles' });
      return;
    }
    // A super admin cannot change their own role's permissions — in
    // particular the `impersonate` capability on the role they hold.
    if (auth.isSuperAdmin && roleKey === auth.role) {
      res.status(403).json({ error: 'You cannot change permissions of your own role' });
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

// ── Custom workspace roles (e.g. Team/Department lead or Supervisor) ──────
const customRoleSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().max(500).optional().nullable(),
  permissions: z.array(z.string().max(80)).max(60).optional(),
  baseRole: z.string().max(50).optional(),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
rbacRouter.post('/roles', canManageRbac, validate(customRoleSchema), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Pool = req.app.locals.pg;
  const auth = req.auth!;
  const body = req.body as z.infer<typeof customRoleSchema>;
  // Only super admins define brand-new workspace roles; workspace admins can
  // toggle permissions of existing roles. (Keeps workspace admins from
  // minting platform-ish privileges.)
  if (!auth.isSuperAdmin) {
    res.status(403).json({ error: 'Only super admins can create custom roles' });
    return;
  }
  try {
    const role = await createCustomRole(pg, body);
    logger.info({ actor: auth.userId, roleKey: role.key }, 'Custom workspace role created');
    res.status(201).json({ role });
  } catch (err) {
    logger.error({ err }, 'Failed to create custom role');
    res.status(500).json({ error: 'Failed to create custom role' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
rbacRouter.put('/roles/:roleKey', canManageRbac, validate(z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().max(500).nullable().optional(),
  permissions: z.array(z.string().max(80)).max(60).optional(),
})), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Pool = req.app.locals.pg;
  const auth = req.auth!;
  if (!auth.isSuperAdmin) {
    res.status(403).json({ error: 'Only super admins can edit custom roles' });
    return;
  }
  try {
    const updated = await updateCustomRole(pg, req.params.roleKey, req.body);
    if (!updated) {
      res.status(404).json({ error: 'Custom role not found (system roles are edited via permission toggles)' });
      return;
    }
    res.json({ role: updated });
  } catch (err) {
    logger.error({ err }, 'Failed to update custom role');
    res.status(500).json({ error: 'Failed to update custom role' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
rbacRouter.delete('/roles/:roleKey', canManageRbac, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Pool = req.app.locals.pg;
  const auth = req.auth!;
  if (!auth.isSuperAdmin) {
    res.status(403).json({ error: 'Only super admins can delete custom roles' });
    return;
  }
  try {
    const result = await deleteCustomRole(pg, req.params.roleKey);
    if (result === 'not_found') { res.status(404).json({ error: 'Role not found' }); return; }
    if (result === 'system') { res.status(422).json({ error: 'System roles cannot be deleted' }); return; }
    logger.info({ actor: auth.userId, roleKey: req.params.roleKey }, 'Custom workspace role deleted');
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete custom role');
    res.status(500).json({ error: 'Failed to delete custom role' });
  }
});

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

    if (userId === req.auth!.userId) {
      res.status(403).json({ error: 'You cannot change your own super admin stage or impersonation ability' });
      return;
    }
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

// ── Create user (super admin only) ──────────────────────────────────
// There was previously NO way to create a user or super admin from the UI:
// registration is self-serve only, Admin Console could list/impersonate and
// stage existing users, and Enterprise create required super access most
// admins couldn't reach. This provisions account + workspace + user (and
// the super-admin stage row when a super role is chosen) in one transaction.
const createPlatformUserSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().max(100).optional(),
  role: z.enum(['agent', 'workspace_admin', 'super_admin_s1', 'super_admin_s2']).default('agent'),
  accountName: z.string().max(100).optional(),
});

rbacRouter.post(
  '/users',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  superAdminMiddleware(),
  validate(createPlatformUserSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = req.app.locals.pg;
    const { email, password, displayName, role, accountName } = req.body as {
      email: string; password: string; displayName?: string;
      role: 'agent' | 'workspace_admin' | 'super_admin_s1' | 'super_admin_s2';
      accountName?: string;
    };
    const client = await pg.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase().trim()]);
      if (existing.rows.length > 0) {
        await client.query('ROLLBACK');
        res.status(409).json({ error: 'A user with this email already exists' });
        return;
      }
      const accountResult = await client.query<{ id: string; name: string }>(
        `INSERT INTO accounts (name, plan, plan_status) VALUES ($1, 'starter', 'active') RETURNING id, name`,
        [(accountName || displayName || email.split('@')[0]).slice(0, 100)],
      );
      const account = accountResult.rows[0];
      const workspaceId = await ensureDefaultWorkspace(client, account.id, account.name);
      const isSuper = role === 'super_admin_s1' || role === 'super_admin_s2';
      const passwordHash = await bcrypt.hash(password, 12);
      const userResult = await client.query<{ id: string; email: string; display_name: string }>(
        `INSERT INTO users (email, password_hash, display_name, role, account_id, workspace_id, verified)
         VALUES ($1, $2, $3, $4, $5, $6, true)
         RETURNING id, email, display_name`,
        [email.toLowerCase().trim(), passwordHash, (displayName || email.split('@')[0]).slice(0, 100),
         isSuper ? 'workspace_admin' : role, account.id, workspaceId],
      );
      const user = userResult.rows[0];
      if (isSuper) {
        await setSuperAdminStage(client as unknown as Pool, user.id, role === 'super_admin_s1' ? 1 : 2);
      }
      await client.query('COMMIT');
      res.status(201).json({
        user: { id: user.id, email: user.email, displayName: user.display_name, role, accountName: account.name },
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      logger.error({ err }, 'Failed to create platform user');
      res.status(500).json({ error: 'Failed to create user' });
    } finally {
      client.release();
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
        `SELECT u.id, u.email, u.display_name,
                CASE WHEN sa.stage = 1 THEN 'super_admin_s1'
                     WHEN sa.stage = 2 THEN 'super_admin_s2'
                     ELSE u.role END AS role,
                u.created_at, a.name AS account_name
         FROM users u
         LEFT JOIN accounts a ON a.id = u.account_id
         LEFT JOIN super_admins sa ON sa.user_id = u.id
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
    const { userId, workspaceId } = req.body as { userId?: string; workspaceId?: string };

    if (!userId || typeof userId !== 'string') {
      res.status(422).json({ error: 'userId is required' });
      return;
    }
    if (userId === req.auth!.userId) {
      res.status(403).json({ error: 'You cannot impersonate yourself' });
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

      // Optional per-workspace impersonation: the workspace must belong to
      // the target's account and the target must be a member (or it is the
      // account's home workspace). The auth middleware re-checks this.
      let impersonateWorkspaceId: string | null = null;
      if (workspaceId && typeof workspaceId === 'string') {
        const wsCheck = await pg.query<{ id: string }>(
          `SELECT w.id FROM workspaces w
           WHERE w.id = $1 AND w.account_id = $2
             AND (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = w.id AND wm.user_id = $3 AND wm.status = 'active')
                  OR EXISTS (SELECT 1 FROM accounts a WHERE a.workspace_id = w.id AND a.id = $2))`,
          [workspaceId, accountId, targetUser.id],
        );
        if (wsCheck.rows.length === 0) {
          res.status(422).json({ error: 'User is not a member of that workspace' });
          return;
        }
        impersonateWorkspaceId = workspaceId;
      }

      const impersonationToken = jwt.sign(
        {
          userId: targetUser.id,
          email: targetUser.email,
          accountId,
          // Bound to the impersonating super admin for audit.
          ...(impersonateWorkspaceId ? { workspaceId: impersonateWorkspaceId } : {}),
          impersonatedBy: req.auth!.userId,
          impersonatedAt: new Date().toISOString(),
        },
        config.jwt.secret,
        { expiresIn: '1h' } as jwt.SignOptions,
      );

      const rbac = await getUserRbac(pg, targetUser.id);

      logger.info(
        { superAdminId: req.auth!.userId, targetUserId: targetUser.id, workspaceId: impersonateWorkspaceId },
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