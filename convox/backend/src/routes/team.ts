import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { validate } from '../validation';
import { getPlanLimits } from '../services/planLimits';
import { inviteSchema, joinSchema, createMemberSchema, departmentSchema, departmentPatchSchema, departmentMemberSchema } from '../validation/team';
import { roleExists } from '../services/rbac';

/** Accept legacy 'admin' plus any workspace role key (custom roles). */
async function normalizeWorkspaceRole(pg: Pool, raw: string | undefined, fallback = 'agent'): Promise<{ role: string; valid: boolean }> {
  const value = raw === 'admin' ? 'workspace_admin' : (raw || fallback);
  // Built-in workspace roles need no lookup; custom role keys must exist.
  if (value === 'agent' || value === 'workspace_admin' || value === 'qa_reviewer') return { role: value, valid: true };
  if (!(await roleExists(pg, value, 'workspace'))) return { role: value, valid: false };
  return { role: value, valid: true };
}

export const teamRouter: Router = Router();

function generateToken(userId: string, email: string, accountId: string): string {
  return jwt.sign({ userId, email, accountId }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn,
  } as jwt.SignOptions);
}

/** Workspace admins (and super admins) manage members/departments. A missing
 *  role (legacy tokens/tests) is treated as admin; an explicit agent role is not. */
function isWorkspaceAdmin(auth: AuthenticatedRequest['auth']): boolean {
  if (!auth) return false;
  if (auth.isSuperAdmin) return true;
  if (!auth.role) return true;
  return /admin|super/i.test(auth.role);
}

async function resolveWorkspaceId(pg: Pool, auth: NonNullable<AuthenticatedRequest['auth']>): Promise<string | null> {
  if (auth.workspaceId) return auth.workspaceId;
  try {
    const r = await pg.query<{ workspace_id: string | null }>(
      'SELECT workspace_id FROM accounts WHERE id = $1',
      [auth.accountId],
    );
    return r.rows[0]?.workspace_id ?? null;
  } catch {
    return null;
  }
}

function adminOnly(res: Response): void {
  res.status(403).json({ error: 'Only workspace admins can manage members and departments' });
}

// ── Public join endpoints (invitee has no session yet) — registered BEFORE
// the auth middleware below. The legacy app had these behind auth too, so
// invite links never actually worked; astryx ports the join page here.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.post('/join', validate(joinSchema), async (req: Request, res: Response): Promise<void> => {
  const { token, password, displayName } = req.body;

  const pg: Pool = req.app.locals.pg;

  try {
    const inviteResult = await pg.query<{
      id: string;
      account_id: string;
      email: string;
      role: string;
      expires_at: string;
      workspace_id: string | null;
      department_id: string | null;
    }>(
      `SELECT ti.id, ti.account_id, ti.email, ti.role, ti.expires_at, a.workspace_id, ti.department_id
       FROM team_invites ti JOIN accounts a ON a.id = ti.account_id
       WHERE ti.token = $1 AND ti.accepted_at IS NULL`,
      [token],
    );

    if (inviteResult.rows.length === 0) {
      res.status(404).json({ error: 'Invalid or expired invite link' });
      return;
    }

    const invite = inviteResult.rows[0];

    if (new Date(invite.expires_at) < new Date()) {
      res.status(410).json({ error: 'This invite has expired' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const userResult = await pg.query<{ id: string; email: string }>(
      `INSERT INTO users (email, password_hash, display_name, role, account_id, workspace_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email`,
      [invite.email, passwordHash, displayName || invite.email.split('@')[0], invite.role, invite.account_id, invite.workspace_id],
    );

    await pg.query(
      'UPDATE team_invites SET accepted_at = NOW() WHERE id = $1',
      [invite.id],
    );
    if (invite.workspace_id) {
      const roleKey = invite.role === 'admin' ? 'workspace_admin' : invite.role;
      if (await roleExists(pg, roleKey, 'workspace').catch(() => false)) {
        await pg.query(
          `INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
           VALUES ($1, $2, $3, 'active', NOW())
           ON CONFLICT (workspace_id, user_id) DO UPDATE SET role_key = $3, status = 'active'`,
          [invite.workspace_id, userResult.rows[0].id, roleKey],
        ).catch(() => undefined);
      }
    }

    // Invited into a department → membership starts with the account.
    if (invite.department_id && invite.workspace_id) {
      await pg.query(
        `INSERT INTO team_members (team_id, user_id, workspace_id)
         VALUES ($1, $2, $3) ON CONFLICT (team_id, user_id) DO NOTHING`,
        [invite.department_id, userResult.rows[0].id, invite.workspace_id],
      ).catch(() => undefined);
    }

    const user = userResult.rows[0];
    const jwtToken = generateToken(user.id, user.email, invite.account_id);

    logger.info({ userId: user.id, email: invite.email }, 'Team invite accepted');

    res.status(201).json({
      token: jwtToken,
      user: {
        id: user.id,
        email: user.email,
        displayName: displayName || invite.email.split('@')[0],
        role: invite.role,
      },
    });
  } catch (err: any) {
    if (err.code === '23505') {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }
    logger.error({ err }, 'Failed to accept invite');
    res.status(500).json({ error: 'Failed to accept invite' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.get('/join/:token', async (req: Request, res: Response): Promise<void> => {
  const { token } = req.params;
  const pg: Pool = req.app.locals.pg;

  try {
    const result = await pg.query<{
      account_name: string;
      email: string;
      role: string;
      expires_at: string;
    }>(
      `SELECT a.name AS account_name, ti.email, ti.role, ti.expires_at
       FROM team_invites ti
       JOIN accounts a ON a.id = ti.account_id
       WHERE ti.token = $1 AND ti.accepted_at IS NULL`,
      [token],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Invalid or expired invite link' });
      return;
    }

    const invite = result.rows[0];

    if (new Date(invite.expires_at) < new Date()) {
      res.status(410).json({ error: 'This invite has expired' });
      return;
    }

    res.json({
      accountName: invite.account_name,
      email: invite.email,
      role: invite.role,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to look up invite');
    res.status(500).json({ error: 'Failed to look up invite' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.use(authMiddleware(true));

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.get('/members', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg;

  try {
    const result = await pg.query<{
      id: string;
      email: string;
      display_name: string;
      role: string;
      status: string;
      avatar_url: string | null;
      created_at: string;
    }>(
      'SELECT id, email, display_name, role, status, avatar_url, created_at FROM users WHERE account_id = $1 ORDER BY created_at ASC',
      [auth.accountId],
    );

    // Departments (teams) each member belongs to — shared-inbox groupings.
    const deptMap = new Map<string, { id: string; name: string }[]>();
    try {
      const deptRows = await pg.query<{ user_id: string; team_id: string; name: string }>(
        `SELECT tm.user_id, tm.team_id, t.name
         FROM team_members tm JOIN teams t ON t.id = tm.team_id
         JOIN users u ON u.id = tm.user_id
         WHERE u.account_id = $1 ORDER BY t.name ASC`,
        [auth.accountId],
      );
      for (const d of deptRows.rows) {
        const arr = deptMap.get(d.user_id) ?? [];
        arr.push({ id: d.team_id, name: d.name });
        deptMap.set(d.user_id, arr);
      }
    } catch { /* teams tables may lag in old DBs — members still list */ }

    res.json({
      members: result.rows.map((r) => ({
        id: r.id,
        email: r.email,
        displayName: r.display_name,
        role: r.role,
        avatarUrl: r.avatar_url,
        status: r.status,
        createdAt: r.created_at,
        departments: deptMap.get(r.id) ?? [],
      })),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch team members');
    res.status(500).json({ error: 'Failed to fetch team members' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.get('/invites', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg;

  try {
    const result = await pg.query<{
      id: string;
      email: string;
      role: string;
      token: string;
      expires_at: string;
      accepted_at: string | null;
      created_at: string;
    }>(
      `SELECT id, email, role, token, expires_at, accepted_at, created_at
       FROM team_invites
       WHERE account_id = $1 AND accepted_at IS NULL AND expires_at > NOW()
       ORDER BY created_at DESC`,
      [auth.accountId],
    );

    res.json({
      invites: result.rows.map((r) => ({
        id: r.id,
        email: r.email,
        role: r.role,
        expiresAt: r.expires_at,
        acceptedAt: r.accepted_at,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch invites');
    res.status(500).json({ error: 'Failed to fetch invites' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.post('/invite', validate(inviteSchema), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const { email, role, departmentId } = req.body as { email: string; role?: string; departmentId?: string };

  const pg: Pool = req.app.locals.pg;

  if (!isWorkspaceAdmin(auth)) {
    adminOnly(res);
    return;
  }

  try {
    const normalized = await normalizeWorkspaceRole(pg, role);
    if (!normalized.valid) {
      res.status(422).json({ error: `Unknown role: ${role}` });
      return;
    }
    const inviteRole = normalized.role;
    // Optional department: must exist in this workspace.
    const wsIdForDept = departmentId ? await resolveWorkspaceId(pg, auth) : null;
    if (departmentId) {
      const dept = await pg.query<{ id: string }>(
        'SELECT id FROM teams WHERE id = $1 AND workspace_id = $2',
        [departmentId, wsIdForDept],
      );
      if (dept.rows.length === 0) {
        res.status(422).json({ error: 'Department not found in this workspace' });
        return;
      }
    }
    const limits = await getPlanLimits(pg, auth.plan.tier, auth.accountId);
    const countResult = await pg.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM users WHERE account_id = $1',
      [auth.accountId],
    );
    const currentUsers = countResult.rows[0]?.count ?? 0;

    const pendingResult = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM team_invites
       WHERE account_id = $1 AND accepted_at IS NULL AND expires_at > NOW()`,
      [auth.accountId],
    );
    const pendingInvites = pendingResult.rows[0]?.count ?? 0;

    if (limits.users !== Infinity && (currentUsers + pendingInvites) >= limits.users) {
      res.status(402).json({
        error: `Your ${auth.plan.tier} plan allows up to ${limits.users} user(s). Upgrade to add more team members.`,
      });
      return;
    }

    const existingUser = await pg.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [email.toLowerCase().trim()],
    );
    if (existingUser.rows.length > 0) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }

    const existingInvite = await pg.query<{ id: string }>(
      `SELECT id FROM team_invites
       WHERE email = $1 AND account_id = $2 AND accepted_at IS NULL AND expires_at > NOW()`,
      [email.toLowerCase().trim(), auth.accountId],
    );
    if (existingInvite.rows.length > 0) {
      res.status(409).json({ error: 'An active invite already exists for this email' });
      return;
    }

    const inviteToken = uuidv4();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    await pg.query(
      `INSERT INTO team_invites (account_id, email, role, token, invited_by, expires_at, department_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [auth.accountId, email.toLowerCase().trim(), inviteRole, inviteToken, auth.userId, expiresAt, departmentId ?? null],
    );

    logger.info({ inviteToken, email }, 'Team invite created');

    res.status(201).json({
      invite: {
        email: email.toLowerCase().trim(),
        role: inviteRole,
        expiresAt,
        departmentId: departmentId ?? null,
        inviteLink: `${config.frontendUrl}/#/join?token=${inviteToken}`,
      },
    });
  } catch (err) {
    logger.error({ err }, 'Failed to create invite');
    res.status(500).json({ error: 'Failed to create invite' });
  }
});


teamRouter.delete(
  '/invites/:inviteId',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const auth = req.auth!;
    const { inviteId } = req.params;
    const pg: Pool = req.app.locals.pg;

    if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }

    try {
      const result = await pg.query(
        `DELETE FROM team_invites WHERE id = $1 AND account_id = $2 RETURNING id`,
        [inviteId, auth.accountId],
      );

      if (result.rows.length === 0) {
        res.status(404).json({ error: 'Invite not found' });
        return;
      }

      res.json({ deleted: true });
    } catch (err) {
      logger.error({ err }, 'Failed to delete invite');
      res.status(500).json({ error: 'Failed to delete invite' });
    }
  },
);

// PATCH /members/:userId — admin edits a member (name / role / suspend).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.patch('/members/:userId', validate(z.object({
  displayName: z.string().min(1).max(100).optional(),
  role: z.string().min(1).max(50).optional(),
  status: z.enum(['active', 'suspended']).optional(),
})), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }
  const pg: Pool = req.app.locals.pg;
  const { displayName, role, status } = req.body as { displayName?: string; role?: string; status?: string };
  let normalizedRole: string | null = null;
  if (role !== undefined) {
    const normalized = await normalizeWorkspaceRole(pg, role);
    if (!normalized.valid) {
      res.status(422).json({ error: `Unknown role: ${role}` });
      return;
    }
    normalizedRole = normalized.role;
  }
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  if (displayName !== undefined) { sets.push(`display_name = $${i++}`); values.push(displayName); }
  if (normalizedRole !== null) { sets.push(`role = $${i++}`); values.push(normalizedRole); }
  if (status !== undefined) {
    if (req.params.userId === auth.userId && status === 'suspended') {
      res.status(400).json({ error: 'You cannot suspend yourself' });
      return;
    }
    sets.push(`status = $${i++}`); values.push(status);
  }
  if (sets.length === 0) {
    res.status(422).json({ error: 'Nothing to update' });
    return;
  }
  values.push(req.params.userId, auth.accountId);
  try {
    const { rows } = await pg.query(
      `UPDATE users SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${i} AND account_id = $${i + 1} RETURNING id, email, display_name, role, status`,
      values,
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Team member not found' });
      return;
    }
    if (normalizedRole !== null) {
      // Keep the workspace membership role in sync so auth resolves the same
      // (custom) role permissions for the active workspace.
      const wsId = await resolveWorkspaceId(pg, auth);
      if (wsId) {
        await pg.query(
          `INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
           VALUES ($1, $2, $3, 'active', NOW())
           ON CONFLICT (workspace_id, user_id) DO UPDATE SET role_key = $3, status = 'active', updated_at = NOW()`,
          [wsId, req.params.userId, normalizedRole],
        ).catch(() => undefined);
      }
    }
    res.json({ member: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update team member');
    res.status(500).json({ error: 'Failed to update team member' });
  }
});

teamRouter.delete(
  '/members/:userId',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const auth = req.auth!;
    const { userId } = req.params;
    const pg: Pool = req.app.locals.pg;

    if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }

    if (userId === auth.userId) {
      res.status(400).json({ error: 'You cannot remove yourself' });
      return;
    }

    try {
      const result = await pg.query(
        `DELETE FROM users WHERE id = $1 AND account_id = $2 RETURNING id`,
        [userId, auth.accountId],
      );

      if (result.rows.length === 0) {
        res.status(404).json({ error: 'Team member not found' });
        return;
      }

      res.json({ removed: true });
    } catch (err) {
      logger.error({ err }, 'Failed to remove team member');
      res.status(500).json({ error: 'Failed to remove team member' });
    }
  },
);

// ── Departments (teams): shared-inbox groupings of agents ─────────────────
// A department is a named team inside the workspace (e.g. Support, Sales).
// Agents (users) can belong to several departments; membership is managed
// here and also set at invite/add time. Admin-only writes.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.get('/departments', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg;
  try {
    const wsId = await resolveWorkspaceId(pg, auth);
    if (!wsId) {
      res.json({ departments: [] });
      return;
    }
    const teams = await pg.query<{ id: string; name: string; description: string | null; created_at: string }>(
      'SELECT id, name, description, created_at FROM teams WHERE workspace_id = $1 ORDER BY name ASC',
      [wsId],
    );
    const memberships = await pg.query<{ team_id: string; user_id: string; email: string; display_name: string }>(
      `SELECT tm.team_id, tm.user_id, u.email, u.display_name
       FROM team_members tm JOIN users u ON u.id = tm.user_id
       WHERE tm.workspace_id = $1 ORDER BY u.display_name ASC`,
      [wsId],
    );
    res.json({
      departments: teams.rows.map((team) => ({
        id: team.id,
        name: team.name,
        description: team.description,
        createdAt: team.created_at,
        members: memberships.rows
          .filter((m) => m.team_id === team.id)
          .map((m) => ({ id: m.user_id, email: m.email, displayName: m.display_name })),
      })),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch departments');
    res.status(500).json({ error: 'Failed to fetch departments' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.post('/departments', validate(departmentSchema), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }
  const pg: Pool = req.app.locals.pg;
  const { name, description } = req.body as { name: string; description?: string };
  try {
    const wsId = await resolveWorkspaceId(pg, auth);
    if (!wsId) {
      res.status(422).json({ error: 'Workspace is not provisioned yet' });
      return;
    }
    const deptLimits = await getPlanLimits(pg, auth.plan.tier, auth.accountId);
    if (deptLimits.departments !== Infinity) {
      const deptCount = await pg.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM teams WHERE workspace_id = $1',
        [wsId],
      );
      if ((deptCount.rows[0]?.count ?? 0) >= deptLimits.departments) {
        res.status(402).json({
          error: `Your ${auth.plan.tier} plan allows up to ${deptLimits.departments} department(s). Upgrade your plan to add more teams.`,
          code: 'PLAN_DEPARTMENT_LIMIT',
        });
        return;
      }
    }
    const { rows } = await pg.query<{ id: string; name: string; description: string | null }>(
      `INSERT INTO teams (workspace_id, name, description, created_by)
       VALUES ($1, $2, $3, $4) RETURNING id, name, description`,
      [wsId, name.trim(), description?.trim() || null, auth.userId],
    );
    logger.info({ departmentId: rows[0].id, name: rows[0].name }, 'Department created');
    res.status(201).json({ department: { ...rows[0], members: [] } });
  } catch (err: any) {
    if (err.code === '23505') {
      res.status(409).json({ error: 'A department with this name already exists' });
      return;
    }
    logger.error({ err }, 'Failed to create department');
    res.status(500).json({ error: 'Failed to create department' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.patch('/departments/:id', validate(departmentPatchSchema), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }
  const pg: Pool = req.app.locals.pg;
  const { name, description } = req.body as { name?: string; description?: string | null };
  try {
    const wsId = await resolveWorkspaceId(pg, auth);
    const sets: string[] = [];
    const values: unknown[] = [];
    let i = 1;
    if (name !== undefined) { sets.push(`name = $${i++}`); values.push(name.trim()); }
    if (description !== undefined) { sets.push(`description = $${i++}`); values.push(description?.trim() || null); }
    if (sets.length === 0) {
      res.status(422).json({ error: 'Nothing to update' });
      return;
    }
    values.push(req.params.id, wsId);
    const { rows } = await pg.query<{ id: string; name: string; description: string | null }>(
      `UPDATE teams SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${i} AND workspace_id = $${i + 1} RETURNING id, name, description`,
      values,
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Department not found' });
      return;
    }
    res.json({ department: rows[0] });
  } catch (err: any) {
    if (err.code === '23505') {
      res.status(409).json({ error: 'A department with this name already exists' });
      return;
    }
    logger.error({ err }, 'Failed to update department');
    res.status(500).json({ error: 'Failed to update department' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.delete('/departments/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }
  const pg: Pool = req.app.locals.pg;
  try {
    const wsId = await resolveWorkspaceId(pg, auth);
    const { rowCount } = await pg.query(
      'DELETE FROM teams WHERE id = $1 AND workspace_id = $2',
      [req.params.id, wsId],
    );
    if (!rowCount) {
      res.status(404).json({ error: 'Department not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete department');
    res.status(500).json({ error: 'Failed to delete department' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.post('/departments/:id/members', validate(departmentMemberSchema), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }
  const pg: Pool = req.app.locals.pg;
  const { userId } = req.body as { userId: string };
  try {
    const wsId = await resolveWorkspaceId(pg, auth);
    const team = await pg.query<{ id: string }>('SELECT id FROM teams WHERE id = $1 AND workspace_id = $2', [req.params.id, wsId]);
    if (team.rows.length === 0) {
      res.status(404).json({ error: 'Department not found' });
      return;
    }
    const user = await pg.query<{ id: string }>(
      'SELECT id FROM users WHERE id = $1 AND account_id = $2',
      [userId, auth.accountId],
    );
    if (user.rows.length === 0) {
      res.status(404).json({ error: 'User not found in this workspace' });
      return;
    }
    await pg.query(
      `INSERT INTO team_members (team_id, user_id, workspace_id)
       VALUES ($1, $2, $3) ON CONFLICT (team_id, user_id) DO NOTHING`,
      [req.params.id, userId, wsId],
    );
    res.status(201).json({ added: true });
  } catch (err) {
    logger.error({ err }, 'Failed to add department member');
    res.status(500).json({ error: 'Failed to add member' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.delete('/departments/:id/members/:userId', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }
  const pg: Pool = req.app.locals.pg;
  try {
    const wsId = await resolveWorkspaceId(pg, auth);
    const { rowCount } = await pg.query(
      'DELETE FROM team_members WHERE team_id = $1 AND user_id = $2 AND workspace_id = $3',
      [req.params.id, req.params.userId, wsId],
    );
    if (!rowCount) {
      res.status(404).json({ error: 'Department member not found' });
      return;
    }
    res.json({ removed: true });
  } catch (err) {
    logger.error({ err }, 'Failed to remove department member');
    res.status(500).json({ error: 'Failed to remove member' });
  }
});

// ── Direct add: admin creates an agent account immediately ────────────────
// Unlike an invite, the user exists right away and can sign in with the
// one-time temporary password returned here (share it securely; password
// reset flow can rotate it). Counts against the plan users limit.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.post('/members', validate(createMemberSchema), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  if (!isWorkspaceAdmin(auth)) { adminOnly(res); return; }
  const pg: Pool = req.app.locals.pg;
  const { email, displayName, role, departmentId } = req.body as {
    email: string; displayName: string; role?: string; departmentId?: string;
  };
  const normalized = await normalizeWorkspaceRole(pg, role);
  if (!normalized.valid) {
    res.status(422).json({ error: `Unknown role: ${role}` });
    return;
  }
  const memberRole = normalized.role;
  const cleanEmail = email.toLowerCase().trim();

  try {
    const limits = await getPlanLimits(pg, auth.plan.tier, auth.accountId);
    const countResult = await pg.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM users WHERE account_id = $1',
      [auth.accountId],
    );
    const pendingResult = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM team_invites
       WHERE account_id = $1 AND accepted_at IS NULL AND expires_at > NOW()`,
      [auth.accountId],
    );
    const used = (countResult.rows[0]?.count ?? 0) + (pendingResult.rows[0]?.count ?? 0);
    if (limits.users !== Infinity && used >= limits.users) {
      res.status(402).json({
        error: `Your ${auth.plan.tier} plan allows up to ${limits.users} user(s). Upgrade to add more team members.`,
      });
      return;
    }

    const existing = await pg.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [cleanEmail]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }

    const wsId = await resolveWorkspaceId(pg, auth);
    if (departmentId) {
      const dept = await pg.query<{ id: string }>(
        'SELECT id FROM teams WHERE id = $1 AND workspace_id = $2',
        [departmentId, wsId],
      );
      if (dept.rows.length === 0) {
        res.status(422).json({ error: 'Department not found in this workspace' });
        return;
      }
    }

    const temporaryPassword = crypto.randomBytes(9).toString('base64url');
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    const created = await pg.query<{ id: string; email: string; display_name: string; role: string; created_at: string }>(
      `INSERT INTO users (email, password_hash, display_name, role, account_id, workspace_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, display_name, role, created_at`,
      [cleanEmail, passwordHash, displayName.trim(), memberRole, auth.accountId, wsId],
    );
    const member = created.rows[0];
    if (wsId) {
      await pg.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
         VALUES ($1, $2, $3, 'active', NOW())
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET role_key = $3, status = 'active', updated_at = NOW()`,
        [wsId, member.id, memberRole],
      ).catch(() => undefined);
    }

    if (departmentId && wsId) {
      await pg.query(
        `INSERT INTO team_members (team_id, user_id, workspace_id)
         VALUES ($1, $2, $3) ON CONFLICT (team_id, user_id) DO NOTHING`,
        [departmentId, member.id, wsId],
      ).catch(() => undefined);
    }

    const jwtToken = generateToken(member.id, member.email, auth.accountId);
    logger.info({ userId: member.id, email: cleanEmail, role: memberRole }, 'Team member added directly by admin');

    res.status(201).json({
      member: {
        id: member.id,
        email: member.email,
        displayName: member.display_name,
        role: member.role,
        avatarUrl: null,
        createdAt: member.created_at,
        departments: departmentId ? [{ id: departmentId }] : [],
      },
      temporaryPassword,
      token: jwtToken,
    });
  } catch (err: any) {
    if (err.code === '23505') {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }
    logger.error({ err }, 'Failed to add team member');
    res.status(500).json({ error: 'Failed to add team member' });
  }
});
