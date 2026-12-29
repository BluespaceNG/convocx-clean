import { Router, Response } from 'express';
import { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { authMiddleware } from '../middleware/auth';
import { superAdminMiddleware } from '../middleware/admin';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { logger } from '../config/logger';
import { invalidateOAuthSettingsCache } from '../services/oauthSettings';
import type { Db } from '../services/conversations';

export const adminRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.use(authMiddleware(true));
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.use(superAdminMiddleware());

function toCamel(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => {
    const mapped: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      const camel = key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      mapped[camel] = value;
    }
    return mapped;
  });
}

// ── Accounts ──────────────────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.get('/accounts', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { status, plan, search, limit = '50', offset = '0' } = req.query as Record<string, string>;

  const conditions: string[] = [];
  const params: unknown[] = [];
  let paramIdx = 1;

  if (status && status !== 'all') {
    conditions.push(`a.plan_status = $${paramIdx}`);
    params.push(status);
    paramIdx++;
  }
  if (plan && plan !== 'all') {
    conditions.push(`a.plan = $${paramIdx}`);
    params.push(plan);
    paramIdx++;
  }
  if (search) {
    conditions.push(`(a.name ILIKE $${paramIdx} OR u.display_name ILIKE $${paramIdx})`);
    params.push(`%${search}%`);
    paramIdx++;
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [{ rows: accounts }, { rows: totalRows }] = await Promise.all([
      // skylos: ignore-start SKY-D211 where-clause has static fragments only; all request values are bound parameters
      pg.query(
        `SELECT
          a.id, a.name, a.plan, a.plan_status AS status,
          a.created_at AS created, a.next_payment_date,
          COALESCE(owner.display_name, 'Unknown') AS owner,
          COALESCE(owner.email, '') AS owner_email,
          COALESCE(member_counts.member_count, 1)::int AS members,
          COALESCE(conv_counts.conv_count, 0)::int AS conversations,
          a.subscription_code IS NOT NULL AND a.plan != 'starter' AS is_paying,
          a.subscription_code IS NOT NULL AS has_subscription
         FROM accounts a
         LEFT JOIN LATERAL (
           SELECT display_name, email FROM users
           WHERE account_id = a.id AND role = 'admin'
           ORDER BY created_at ASC LIMIT 1
         ) owner ON true
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS member_count FROM users WHERE account_id = a.id
         ) member_counts ON true
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS conv_count FROM conversations WHERE account_id = a.id
         ) conv_counts ON true
         ${where}
         ORDER BY a.created_at DESC
         LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
        [...params, parseInt(limit, 10), parseInt(offset, 10)],
      ),
      // skylos: ignore-end
      // skylos: ignore-start SKY-D211 where-clause has static fragments only; all request values are bound parameters
      pg.query(
        `SELECT COUNT(*)::int AS total FROM accounts a ${where}`,
        params,
      ),
      // skylos: ignore-end
    ]);

    res.json({
      data: toCamel(accounts),
      total: totalRows[0]?.total ?? 0,
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch admin accounts');
    res.status(500).json({ error: 'Failed to fetch accounts' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.get('/accounts/stats', async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = _req.db ?? (_req.app.locals.pg as Pool);

  try {
    const { rows } = await pg.query<{
      total: number;
      active: number;
      trial: number;
      suspended: number;
      mrr: number;
    }>(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE plan_status = 'active')::int AS active,
         COUNT(*) FILTER (WHERE plan_status = 'trial' OR (plan = 'starter' AND subscription_code IS NULL))::int AS trial,
         COUNT(*) FILTER (WHERE plan_status = 'suspended')::int AS suspended,
         COALESCE(SUM(CASE
           WHEN plan = 'growth' THEN 7900
           WHEN plan = 'business' THEN 19500
           ELSE 0
         END) FILTER (WHERE plan_status = 'active'), 0)::int AS mrr
       FROM accounts`
    );

    res.json(rows[0]);
  } catch (err) {
    logger.error({ err }, 'Failed to fetch account stats');
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.get('/accounts/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { id } = req.params;

  try {
    const { rows } = await pg.query(
      `SELECT
         a.id, a.name, a.plan, a.plan_status AS status,
         a.created_at AS created, a.next_payment_date,
         a.subscription_code, a.paystack_customer_code,
         COALESCE(owner.display_name, 'Unknown') AS owner,
         COALESCE(owner.email, '') AS owner_email,
         COALESCE(owner.id::text, '') AS owner_id,
         COALESCE(member_counts.member_count, 1)::int AS members,
         COALESCE(conv_counts.conv_count, 0)::int AS conversations
       FROM accounts a
       LEFT JOIN LATERAL (
         SELECT id, display_name, email FROM users
         WHERE account_id = a.id AND role = 'admin'
         ORDER BY created_at ASC LIMIT 1
       ) owner ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS member_count FROM users WHERE account_id = a.id
       ) member_counts ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS conv_count FROM conversations WHERE account_id = a.id
       ) conv_counts ON true
       WHERE a.id = $1`,
      [id],
    );

    if (rows.length === 0) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    const members = await pg.query(
      `SELECT id, email, display_name, role, avatar_url, created_at
       FROM users WHERE account_id = $1 ORDER BY created_at ASC`,
      [id],
    );

    res.json({
      ...toCamel(rows)[0],
      teamMembers: toCamel(members.rows),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch account detail');
    res.status(500).json({ error: 'Failed to fetch account' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.post('/accounts/:id/suspend', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { id } = req.params;

  try {
    const result = await pg.query(
      `UPDATE accounts SET plan_status = 'suspended', updated_at = NOW()
       WHERE id = $1 AND plan_status != 'suspended'
       RETURNING name`,
      [id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Account not found or already suspended' });
      return;
    }

    logger.info({ accountId: id }, 'Account suspended');
    res.json({ suspended: true, name: result.rows[0].name });
  } catch (err) {
    logger.error({ err }, 'Failed to suspend account');
    res.status(500).json({ error: 'Failed to suspend account' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.post('/accounts/:id/reactivate', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { id } = req.params;

  try {
    const result = await pg.query(
      `UPDATE accounts SET plan_status = 'active', updated_at = NOW()
       WHERE id = $1 AND plan_status = 'suspended'
       RETURNING name`,
      [id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Account not found or not suspended' });
      return;
    }

    logger.info({ accountId: id }, 'Account reactivated');
    res.json({ reactivated: true, name: result.rows[0].name });
  } catch (err) {
    logger.error({ err }, 'Failed to reactivate account');
    res.status(500).json({ error: 'Failed to reactivate account' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.delete('/accounts/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { id } = req.params;

  try {
    const result = await pg.query(
      'DELETE FROM accounts WHERE id = $1 RETURNING name',
      [id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    logger.info({ accountId: id }, 'Account deleted');
    res.json({ deleted: true, name: result.rows[0].name });
  } catch (err) {
    logger.error({ err }, 'Failed to delete account');
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.post('/accounts/:id/impersonate', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { id } = req.params;

  try {
    const { rows } = await pg.query<{ user_id: string; email: string; display_name: string }>(
      `SELECT id AS user_id, email, display_name FROM users
       WHERE account_id = $1 AND role = 'admin'
       ORDER BY created_at ASC LIMIT 1`,
      [id],
    );

    if (rows.length === 0) {
      res.status(404).json({ error: 'No admin user found for this account' });
      return;
    }

    const user = rows[0];
    const token = jwt.sign(
      {
        userId: user.user_id,
        email: user.email,
        accountId: id,
        impersonatedBy: req.auth!.userId,
      },
      config.jwt.secret,
      { expiresIn: '1h' } as jwt.SignOptions,
    );

    logger.info({ accountId: id, by: req.auth!.userId }, 'Account impersonation');
    res.json({ token, accountId: id, userName: user.display_name, userEmail: user.email });
  } catch (err) {
    logger.error({ err }, 'Failed to impersonate account');
    res.status(500).json({ error: 'Failed to impersonate' });
  }
});

// ── Users ─────────────────────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.get('/users', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { role, search, limit = '50', offset = '0' } = req.query as Record<string, string>;

  const conditions: string[] = [];
  const params: unknown[] = [];
  let paramIdx = 1;

  if (role && role !== 'all') {
    conditions.push(`u.role = $${paramIdx}`);
    params.push(role);
    paramIdx++;
  }
  if (search) {
    conditions.push(`(u.display_name ILIKE $${paramIdx} OR u.email ILIKE $${paramIdx})`);
    params.push(`%${search}%`);
    paramIdx++;
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [{ rows: users }, { rows: totalRows }] = await Promise.all([
      // skylos: ignore-start SKY-D211 where-clause has static fragments only; all request values are bound parameters
      pg.query(
        `SELECT
           u.id, u.email, u.display_name, u.role, u.avatar_url,
           u.created_at AS joined,
           a.name AS account_name, a.id AS account_id
         FROM users u
         JOIN accounts a ON a.id = u.account_id
         ${where}
         ORDER BY u.created_at DESC
         LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
        [...params, parseInt(limit, 10), parseInt(offset, 10)],
      ),
      // skylos: ignore-end
      // skylos: ignore-start SKY-D211 where-clause has static fragments only; all request values are bound parameters
      pg.query(
        `SELECT COUNT(*)::int AS total FROM users u ${where}`,
        params,
      ),
      // skylos: ignore-end
    ]);

    res.json({
      data: toCamel(users),
      total: totalRows[0]?.total ?? 0,
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch admin users');
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.get('/users/stats', async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = _req.db ?? (_req.app.locals.pg as Pool);

  try {
    const { rows } = await pg.query<{
      total: number;
      admins: number;
      agents: number;
    }>(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE role = 'admin')::int AS admins,
         COUNT(*) FILTER (WHERE role = 'agent')::int AS agents
       FROM users`
    );

    res.json(rows[0]);
  } catch (err) {
    logger.error({ err }, 'Failed to fetch user stats');
    res.status(500).json({ error: 'Failed to fetch user stats' });
  }
});

// ── Teams ─────────────────────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.get('/teams', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const { rows } = await pg.query<{
      account_id: string;
      account_name: string;
      member_count: number;
      owner_name: string;
      owner_email: string;
    }>(
      `SELECT
         a.id AS account_id, a.name AS account_name,
         COUNT(u.id)::int AS member_count,
         COALESCE(owner.display_name, 'No owner') AS owner_name,
         COALESCE(owner.email, '') AS owner_email
       FROM accounts a
       LEFT JOIN users u ON u.account_id = a.id
       LEFT JOIN LATERAL (
         SELECT display_name, email FROM users
         WHERE account_id = a.id AND role = 'admin'
         ORDER BY created_at ASC LIMIT 1
       ) owner ON true
       GROUP BY a.id, a.name, owner.display_name, owner.email
       ORDER BY a.name ASC`
    );

    res.json({ data: toCamel(rows) });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch teams');
    res.status(500).json({ error: 'Failed to fetch teams' });
  }
});

// ── Settings ──────────────────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.get('/settings', async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = _req.db ?? (_req.app.locals.pg as Pool);

  try {
    const { rows } = await pg.query<{ key: string; value: unknown; updated_at: string }>(
      'SELECT key, value, updated_at FROM platform_settings ORDER BY key',
    );

    const settings: Record<string, unknown> = {};
    for (const row of rows) {
      try {
        settings[row.key] = JSON.parse(row.value as string);
      } catch {
        settings[row.key] = row.value;
      }
    }

    res.json(settings);
  } catch (err) {
    logger.error({ err }, 'Failed to fetch settings');
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
adminRouter.patch('/settings', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const updates = req.body as Record<string, unknown>;

  if (!updates || typeof updates !== 'object') {
    res.status(400).json({ error: 'Request body must be an object of key/value pairs' });
    return;
  }

  try {
    for (const [key, value] of Object.entries(updates)) {
      await pg.query(
        `INSERT INTO platform_settings (key, value, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_at = NOW()`,
        [key, JSON.stringify(value)],
      );
    }

    // Admin saves (Services OAuth apps/active toggles, integrations) take
    // effect immediately rather than waiting for the 15s settings cache TTL.
    invalidateOAuthSettingsCache();
    logger.info({ keys: Object.keys(updates) }, 'Platform settings updated');
    res.json({ updated: true, keys: Object.keys(updates) });
  } catch (err) {
    logger.error({ err }, 'Failed to update settings');
    res.status(500).json({ error: 'Failed to update settings' });
  }
});
