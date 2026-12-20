/**
 * Enterprise Console (super users) — business + platform administration,
 * adjusted to ConvoCX: messaging/voice/email channels instead of publishing.
 *
 * Sections: Dashboard (totals, revenue computed from plan distribution,
 * charts) · Health (channel disconnections/failures by network) · Users
 * (list + create) · Workspaces (list, create, per-workspace drill-down with
 * channels/usage/receipts) · Receipts (manual invoices, CRUD) · Plans
 * (DB-managed, fallback to built-ins) · Settings (system/billing/onboarding/
 * payment platform KV).
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import type { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';
import { ensureDefaultWorkspace } from '../services/workspaceProvision';
import { getPlanLimits, invalidatePlanLimitsCache } from '../services/planLimits';
import { recordTrialUsage } from '../services/trialUsage';
import { getMixpostWorkspacePlan, syncPlanToMixpost } from '../services/mixpostPlanSync';
import { getAiCreditsUsed } from '../services/aiCredits';
import { getStorageUsedBytes } from '../services/storageUsage';

export const enterpriseRouter: Router = Router();

const SUPER_GUARD = (req: AuthenticatedRequest): boolean => {
  const auth = req.auth!;
  return auth.isSuperAdmin || ['super_admin_s1', 'super_admin_s2'].includes(auth.role ?? '');
};

import type { NextFunction } from 'express';

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.use(authMiddleware(true));

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (!SUPER_GUARD(req)) {
    res.status(403).json({ error: 'Super admin access required' });
    return;
  }
  next();
});

const PLAN_MONTHLY: Record<string, number> = { starter: 0, growth: 7900, business: 19500 };

function paging(req: AuthenticatedRequest): { page: number; perPage: number; offset: number } {
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.perPage) || 20));
  return { page, perPage, offset: (page - 1) * perPage };
}

const LIMIT_KEYS = ['channels', 'users', 'conversationsPerDay', 'departments', 'templates', 'aiCredits', 'storageMb', 'csvImportRows', 'discoverySearches'] as const;


// ── Dashboard ───────────────────────────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/overview', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const users = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM users');
    const workspaces = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM accounts');
    const conversations = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM conversations');

    // Plan distribution: count accounts per plan tier.
    const dist = await pg.query<{ plan: string; count: number }>(
      `SELECT COALESCE(plan, 'starter') AS plan, COUNT(*)::int AS count FROM accounts GROUP BY COALESCE(plan, 'starter')`,
    );
    const byPlan = dist.rows.map((r) => ({
      tier: r.plan,
      count: r.count,
      mrr: (PLAN_MONTHLY[r.plan] ?? 0) * r.count,
    }));
    const mrr = byPlan.reduce((sum, p) => sum + p.mrr, 0);

    // Trials: starter accounts younger than 14 days without subscription.
    const trials = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM accounts
       WHERE COALESCE(plan, 'starter') = 'starter' AND subscription_code IS NULL
         AND (trial_ends_at IS NULL OR trial_ends_at > NOW())
         AND created_at > NOW() - INTERVAL '14 days'`,
    );

    // Charts: users/workspaces created per day for the last 10 days.
    const usersChart = await pg.query<{ day: string; count: number }>(
      `SELECT TO_CHAR(d.day, 'YYYY-MM-DD') AS day, COALESCE(c.count, 0)::int AS count
       FROM generate_series(CURRENT_DATE - INTERVAL '9 days', CURRENT_DATE, INTERVAL '1 day') AS d(day)
       LEFT JOIN (SELECT DATE(created_at) AS day, COUNT(*)::int AS count FROM users GROUP BY 1) c ON c.day = d.day::date
       ORDER BY d.day`,
    );
    const wsChart = await pg.query<{ day: string; count: number }>(
      `SELECT TO_CHAR(d.day, 'YYYY-MM-DD') AS day, COALESCE(c.count, 0)::int AS count
       FROM generate_series(CURRENT_DATE - INTERVAL '9 days', CURRENT_DATE, INTERVAL '1 day') AS d(day)
       LEFT JOIN (SELECT DATE(created_at) AS day, COUNT(*)::int AS count FROM accounts GROUP BY 1) c ON c.day = d.day::date
       ORDER BY d.day`,
    );

    // Disconnected channels across every workspace (the ConvoCX equivalent of
    // AllPost's 'disconnected social accounts' banner).
    const disconnected = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM channels WHERE connection_status <> 'connected'`,
    );
    const disconnectedCount = disconnected.rows[0]?.count ?? 0;

    const warnings: string[] = [];
    if (!process.env.SMTP_HOST) warnings.push('System email (SMTP) is not configured');
    if (!process.env.S3_BUCKET && !process.env.AWS_S3_BUCKET) warnings.push('Object storage (S3) is not configured');

    const subCounts = await pg.query<{ past_due: number; canceled: number }>(
      `SELECT
         COUNT(*) FILTER (WHERE plan_status = 'past_due')::int AS past_due,
         COUNT(*) FILTER (WHERE plan_status = 'canceled')::int AS canceled
       FROM accounts`,
    );
    const pastDueCount = subCounts.rows[0]?.past_due ?? 0;
    const trialsEndingSoon = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM accounts
       WHERE COALESCE(plan, 'starter') = 'starter' AND subscription_code IS NULL AND (
         (trial_ends_at IS NOT NULL AND trial_ends_at > NOW() AND trial_ends_at <= NOW() + INTERVAL '7 days')
         OR (trial_ends_at IS NULL AND created_at > NOW() - INTERVAL '14 days' AND created_at <= NOW() - INTERVAL '7 days')
       )`,
    ).catch(() => ({ rows: [{ count: 0 }] }));
    const failedDeliveries = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM webhook_deliveries
       WHERE status = 'failed' AND created_at > NOW() - INTERVAL '24 hours'`,
    ).catch(() => ({ rows: [{ count: 0 }] }));
    const attention: Array<{ key: string; label: string; count: number; section: string }> = [];
    if (pastDueCount > 0) attention.push({ key: 'past-due', label: 'workspaces past due', count: pastDueCount, section: 'workspaces' });
    if ((trialsEndingSoon.rows[0]?.count ?? 0) > 0) attention.push({ key: 'trials-ending', label: 'trials ending within 7 days', count: trialsEndingSoon.rows[0].count, section: 'workspaces' });
    if (disconnectedCount > 0) attention.push({ key: 'disconnected', label: 'disconnected channels', count: disconnectedCount, section: 'health' });
    if ((failedDeliveries.rows[0]?.count ?? 0) > 0) attention.push({ key: 'failed-deliveries', label: 'failed webhook deliveries (24h)', count: failedDeliveries.rows[0].count, section: 'health' });

    res.json({
      users: users.rows[0]?.count ?? 0,
      workspaces: workspaces.rows[0]?.count ?? 0,
      conversations: conversations.rows[0]?.count ?? 0,
      mrr,
      arr: mrr * 12,
      payingCustomers: byPlan.filter((p) => p.tier !== 'starter').reduce((s, p) => s + p.count, 0),
      activeTrials: trials.rows[0]?.count ?? 0,
      pastDue: pastDueCount,
      canceling: subCounts.rows[0]?.canceled ?? 0,
      attention,
      byPlan,
      usersChart: usersChart.rows,
      workspacesChart: wsChart.rows,
      disconnectedChannels: disconnectedCount,
      warnings,
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load enterprise overview');
    res.status(500).json({ error: 'Failed to load overview' });
  }
});

// ── Health: channel disconnection/failure summary ───────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/health', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const byPlatform = await pg.query<{ platform: string; count: number }>(
      `SELECT platform, COUNT(*)::int AS count FROM channels
       WHERE connection_status <> 'connected' GROUP BY platform ORDER BY count DESC`,
    );
    const affected = await pg.query<{ name: string; count: number }>(
      `SELECT a.name, COUNT(c.id)::int AS count FROM channels c
       JOIN accounts a ON a.id = c.account_id
       WHERE c.connection_status <> 'connected'
       GROUP BY a.name ORDER BY count DESC LIMIT 5`,
    );
    const disconnectedTotal = byPlatform.rows.reduce((sum, r) => sum + r.count, 0);
    res.json({
      disconnected: disconnectedTotal,
      byPlatform: byPlatform.rows,
      mostAffected: affected.rows,
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load enterprise health');
    res.status(500).json({ error: 'Failed to load health' });
  }
});

// ── Users: list with workspace counts + create ──────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/users', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { page, perPage, offset } = paging(req);
    const q = String(req.query.q ?? '').trim();
    const role = String(req.query.role ?? '').trim();
    const where: string[] = [];
    const params: unknown[] = [];
    if (q) { params.push(`%${q}%`); where.push(`(u.email ILIKE $${params.length} OR u.display_name ILIKE $${params.length})`); }
    if (role) {
      params.push(role);
      where.push(`(CASE WHEN sa.stage = 1 THEN 'super_admin_s1' WHEN sa.stage = 2 THEN 'super_admin_s2' ELSE u.role END) = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const totalRes = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM users u LEFT JOIN super_admins sa ON sa.user_id = u.id ${whereSql}`,
      params,
    );
    const total = totalRes.rows[0]?.count ?? 0;
    const { rows } = await pg.query<{ id: string; display_name: string; email: string; avatar_url: string | null; role: string; effective_role: string | null; workspaces: number; created_at: string }>(
      `SELECT u.id, u.display_name, u.email, u.avatar_url, u.role, u.created_at::text,
              CASE WHEN sa.stage = 1 THEN 'super_admin_s1' WHEN sa.stage = 2 THEN 'super_admin_s2' ELSE NULL END AS effective_role,
              (SELECT COUNT(*)::int FROM (
                 SELECT workspace_id FROM workspace_members WHERE user_id = u.id
                 UNION
                 SELECT a.workspace_id FROM accounts a WHERE a.id = u.account_id AND a.workspace_id IS NOT NULL
               ) s) AS workspaces
       FROM users u LEFT JOIN super_admins sa ON sa.user_id = u.id
       ${whereSql}
       ORDER BY u.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, perPage, offset],
    );
    res.json({
      users: rows.map((r) => ({ id: r.id, name: r.display_name, email: r.email, avatarUrl: r.avatar_url, role: r.role, effectiveRole: r.effective_role ?? r.role, workspaces: r.workspaces, createdAt: r.created_at })),
      total, page, perPage,
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list enterprise users');
    res.status(500).json({ error: 'Failed to list users' });
  }
});

// GET /users/:id — full user detail for the Enterprise console: profile,
// effective role, every workspace the user belongs to (memberships + home
// workspace) with plan/usage counts, linked SSO identities, and whether
// the caller may impersonate this user (stage-1 supers, never themselves).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/users/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const userRes = await pg.query<{
      id: string; display_name: string; email: string; avatar_url: string | null;
      role: string; created_at: string; account_id: string; workspace_id: string | null;
      account_name: string; plan: string;
    }>(
      `SELECT u.id, u.display_name, u.email, u.avatar_url, u.role, u.created_at::text,
              u.account_id, u.workspace_id, a.name AS account_name, COALESCE(a.plan, 'starter') AS plan
       FROM users u JOIN accounts a ON a.id = u.account_id WHERE u.id = $1`,
      [req.params.id],
    );
    if (userRes.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const u = userRes.rows[0];

    let superAdminStage: number | null = null;
    try {
      const sa = await pg.query<{ stage: number }>('SELECT stage FROM super_admins WHERE user_id = $1', [u.id]);
      superAdminStage = sa.rows[0]?.stage ?? null;
    } catch { /* super_admins may lag in old DBs */ }

    let linkedProviders: { provider: string; providerUserId: string; providerWorkspaceId: string | null }[] = [];
    try {
      const links = await pg.query<{ provider: string; provider_user_id: string; provider_workspace_id: string | null }>(
        'SELECT provider, provider_user_id, provider_workspace_id FROM sso_links WHERE convox_user_id = $1',
        [u.id],
      );
      linkedProviders = links.rows.map((r) => ({ provider: r.provider, providerUserId: r.provider_user_id, providerWorkspaceId: r.provider_workspace_id }));
    } catch { /* sso_links best-effort */ }

    interface WsRow {
      workspace_id: string; workspace_name: string; account_id: string; account_name: string;
      plan: string; plan_status: string; role_key: string; status: string; joined_at: string | null;
      channels_count: number; conversations_count: number; members_count: number;
    }
    const wsCols = `w.id AS workspace_id, w.name AS workspace_name, a.id AS account_id, a.name AS account_name,
       COALESCE(a.plan, 'starter') AS plan, a.plan_status,
       (SELECT COUNT(*)::int FROM channels c WHERE c.workspace_id = w.id) AS channels_count,
       (SELECT COUNT(*)::int FROM conversations c WHERE c.workspace_id = w.id) AS conversations_count,
       (SELECT COUNT(*)::int FROM users x WHERE x.account_id = a.id) AS members_count`;
    const seen = new Set<string>();
    const workspaces: (WsRow & { isHome: boolean })[] = [];
    try {
      const m = await pg.query<WsRow>(
        `SELECT ${wsCols}, wm.role_key, wm.status, wm.joined_at::text
         FROM workspace_members wm
         JOIN workspaces w ON w.id = wm.workspace_id
         JOIN accounts a ON a.id = w.account_id
         WHERE wm.user_id = $1 ORDER BY w.name ASC`,
        [u.id],
      );
      for (const r of m.rows) {
        if (!seen.has(r.workspace_id)) {
          seen.add(r.workspace_id);
          workspaces.push({ ...r, isHome: r.workspace_id === (u.workspace_id ?? null) });
        }
      }
    } catch { /* memberships best-effort */ }
    // Home workspace (account's workspace) when not already a membership row.
    try {
      const home = await pg.query<WsRow>(
        `SELECT ${wsCols}, $2::text AS role_key, 'active' AS status, u.created_at::text AS joined_at
         FROM users u
         JOIN accounts a ON a.id = u.account_id
         JOIN workspaces w ON w.id = a.workspace_id
         WHERE u.id = $1 AND a.workspace_id IS NOT NULL`,
        [u.id, u.role],
      );
      for (const r of home.rows) {
        if (!seen.has(r.workspace_id)) {
          seen.add(r.workspace_id);
          workspaces.push({ ...r, isHome: true });
        }
      }
    } catch { /* home workspace best-effort */ }

    const effectiveRole = superAdminStage === 1 ? 'super_admin_s1'
      : superAdminStage === 2 ? 'super_admin_s2'
      : u.role;

    res.json({
      user: {
        id: u.id, name: u.display_name, email: u.email, avatarUrl: u.avatar_url,
        role: u.role, effectiveRole, superAdminStage,
        accountId: u.account_id, accountName: u.account_name, plan: u.plan,
        createdAt: u.created_at,
      },
      canImpersonate: req.auth!.superAdminStage === 1 && u.id !== req.auth!.userId,
      linkedProviders,
      workspaces: workspaces.map((w) => ({
        id: w.workspace_id, name: w.workspace_name,
        accountId: w.account_id, accountName: w.account_name,
        plan: w.plan, planStatus: w.plan_status,
        role: w.role_key, status: w.status, joinedAt: w.joined_at, isHome: w.isHome,
        channels: w.channels_count, conversations: w.conversations_count, members: w.members_count,
      })),
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load enterprise user detail');
    res.status(500).json({ error: 'Failed to load user' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.post('/users', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { name, email, password, accountId } = req.body as { name?: string; email?: string; password?: string; accountId?: string };
  if (!email || !password || String(password).length < 8) {
    res.status(422).json({ error: 'Email and a password of at least 8 characters are required' });
    return;
  }
  try {
    const exists = await pg.query('SELECT 1 FROM users WHERE email = $1', [String(email).toLowerCase().trim()]);
    if (exists.rows.length > 0) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }
    const hash = await bcrypt.hash(String(password), 12);
    const { rows } = await pg.query<{ id: string; display_name: string; email: string }>(
      `INSERT INTO users (email, password_hash, display_name, role, account_id, verified)
       VALUES ($1, $2, $3, 'agent', $4, TRUE) RETURNING id, display_name, email`,
      [String(email).toLowerCase().trim(), hash, String(name ?? email).slice(0, 120), accountId ?? null],
    );
    logger.info({ userId: rows[0].id, by: req.auth!.userId }, 'Enterprise user created');
    res.status(201).json({ user: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to create enterprise user');
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// ── Workspaces: list, create, drill-down ────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/workspaces', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { page, perPage, offset } = paging(req);
    const q = String(req.query.q ?? '').trim();
    const plan = String(req.query.plan ?? '').trim();
    const statusTab = String(req.query.statusTab ?? '').trim();
    const where: string[] = [];
    const params: unknown[] = [];
    if (q) { params.push(`%${q}%`); where.push(`a.name ILIKE $${params.length}`); }
    if (plan) { params.push(plan); where.push(`COALESCE(a.plan, 'starter') = $${params.length}`); }
    const TRIAL_SQL = `(COALESCE(a.plan, 'starter') = 'starter' AND (a.trial_ends_at > NOW() OR (a.trial_ends_at IS NULL AND a.subscription_code IS NULL AND a.created_at > NOW() - INTERVAL '14 days')))`;
    if (statusTab === 'paying') where.push(`a.subscription_code IS NOT NULL AND a.plan_status = 'active'`);
    else if (statusTab === 'active') where.push(`a.plan_status = 'active'`);
    else if (statusTab === 'trialing') where.push(`a.subscription_code IS NULL AND ${TRIAL_SQL}`);
    else if (statusTab === 'past_due') where.push(`a.plan_status = 'past_due'`);
    else if (statusTab === 'canceled') where.push(`a.plan_status = 'canceled'`);
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // Tab counts over the q/plan-filtered set (one round trip, FILTER clauses).
    const baseWhere: string[] = [];
    const baseParams: unknown[] = [];
    if (q) { baseParams.push(`%${q}%`); baseWhere.push(`a.name ILIKE $${baseParams.length}`); }
    if (plan) { baseParams.push(plan); baseWhere.push(`COALESCE(a.plan, 'starter') = $${baseParams.length}`); }
    const baseSql = baseWhere.length ? `WHERE ${baseWhere.join(' AND ')}` : '';
    const countsRes = await pg.query<{ all: number; paying: number; active: number; trialing: number; past_due: number; canceled: number }>(
      `SELECT
         COUNT(*)::int AS all,
         COUNT(*) FILTER (WHERE a.subscription_code IS NOT NULL AND a.plan_status = 'active')::int AS paying,
         COUNT(*) FILTER (WHERE a.plan_status = 'active')::int AS active,
         COUNT(*) FILTER (WHERE a.subscription_code IS NULL AND ${TRIAL_SQL})::int AS trialing,
         COUNT(*) FILTER (WHERE a.plan_status = 'past_due')::int AS past_due,
         COUNT(*) FILTER (WHERE a.plan_status = 'canceled')::int AS canceled
       FROM accounts a ${baseSql}`,
      baseParams,
    );
    const statusCounts = countsRes.rows[0] ?? { all: 0, paying: 0, active: 0, trialing: 0, past_due: 0, canceled: 0 };
    const totalRes = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM accounts a ${whereSql}`,
      params,
    );
    const total = totalRes.rows[0]?.count ?? 0;
    const { rows } = await pg.query<{ id: string; name: string; plan: string; plan_status: string; owner: string | null; channels: number; created_at: string }>(
      `SELECT a.id, a.name, COALESCE(a.plan, 'starter') AS plan, a.plan_status,
              (SELECT u.display_name FROM users u WHERE u.account_id = a.id ORDER BY u.created_at ASC LIMIT 1) AS owner,
              (SELECT COUNT(*)::int FROM channels c WHERE c.account_id = a.id) AS channels,
              a.created_at::text
       FROM accounts a ${whereSql} ORDER BY a.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, perPage, offset],
    );
    res.json({
      workspaces: rows.map((r) => ({
        id: r.id, name: r.name, plan: r.plan, planStatus: r.plan_status,
        owner: r.owner, channels: r.channels, createdAt: r.created_at,
      })),
      total, page, perPage, statusCounts,
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list enterprise workspaces');
    res.status(500).json({ error: 'Failed to list workspaces' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.post('/workspaces', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { name, ownerEmail } = req.body as { name?: string; ownerEmail?: string };
  if (!name) {
    res.status(422).json({ error: 'Workspace name is required' });
    return;
  }
  try {
    const { rows } = await pg.query<{ id: string; name: string }>(
      `INSERT INTO accounts (name, plan, plan_status) VALUES ($1, 'starter', 'active') RETURNING id, name`,
      [String(name).slice(0, 160)],
    );
    const provisionedWorkspaceId = await ensureDefaultWorkspace(pg, rows[0].id, rows[0].name);
    // Attach the owner if the email exists (enterprise-created workspace).
    let trialEligible: boolean | null = null;
    if (ownerEmail) {
      const owner = await pg.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [String(ownerEmail).toLowerCase().trim()]);
      if (owner.rows[0]) {
        // Membership, not a move: the owner keeps their home workspace and
        // gains access to this one (switchable from the workspace menu).
        await pg.query(
          `INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
           VALUES ($1, $2, 'workspace_admin', 'active', NOW())
           ON CONFLICT (workspace_id, user_id) DO UPDATE SET role_key = 'workspace_admin', status = 'active'`,
          [provisionedWorkspaceId, owner.rows[0].id],
        );
        // One trial per owner: a repeat owner gets this workspace with its
        // trial already ended (trial_ends_at in the past).
        trialEligible = await recordTrialUsage(pg, owner.rows[0].id, rows[0].id);
        if (!trialEligible) {
          await pg.query("UPDATE accounts SET trial_ends_at = NOW() - INTERVAL '1 second' WHERE id = $1", [rows[0].id]);
        }
      }
    }
    res.status(201).json({ workspace: rows[0], trialEligible });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to create enterprise workspace');
    res.status(500).json({ error: 'Failed to create workspace' });
  }
});

// PATCH /workspaces/:id/plan — assign a plan to a workspace (super admin).
// This is the manual/comped path: choosing 'unlimited' GRANTS the unlimited
// plan with NO Paystack subscription (subscription fields cleared, status
// active) — previously there was no UI or endpoint to change a plan at all
// (Plans section only edits plan definitions; assignment happened only via
// Paystack checkout/webhook).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.patch('/workspaces/:id/plan', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  const { plan, status } = req.body as { plan?: string; status?: string };
  const PLANS = ['starter', 'growth', 'business', 'unlimited'];
  if (!plan || !PLANS.includes(plan)) {
    res.status(422).json({ error: `plan must be one of: ${PLANS.join(', ')}` });
    return;
  }
  if (status !== undefined && !['active', 'past_due', 'canceled'].includes(status)) {
    res.status(422).json({ error: 'status must be active, past_due, or canceled' });
    return;
  }
  try {
    const grantUnlimited = plan === 'unlimited';
    const { rows } = await pg.query<{ id: string; name: string; plan: string; plan_status: string }>(
      `UPDATE accounts SET
         plan = $2,
         plan_status = COALESCE($3, plan_status),
         subscription_code = CASE WHEN $4 THEN NULL ELSE subscription_code END,
         email_token = CASE WHEN $4 THEN NULL ELSE email_token END,
         updated_at = NOW()
       WHERE id = $1
       RETURNING id, name, plan, plan_status`,
      [req.params.id, plan, status ?? null, grantUnlimited],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    invalidatePlanLimitsCache();
    logger.info({ actor: req.auth!.userId, workspaceId: req.params.id, plan, status: status ?? null, comped: grantUnlimited }, 'Workspace plan assigned by super admin');
    // Tie-in: mirror the assignment into the linked Mixpost workspace so one
    // subscription covers both apps. Best-effort.
    let mixpostSync: { status: string; detail?: string } = { status: 'skipped', detail: 'no linked Mixpost workspace' };
    try {
      const link = await pg.query<{ provider_workspace_id: string }>(
        `SELECT sl.provider_workspace_id FROM sso_links sl JOIN users u ON u.id = sl.convox_user_id
         WHERE u.account_id = $1 AND sl.provider = 'allpost' AND sl.provider_workspace_id IS NOT NULL LIMIT 1`,
        [req.params.id],
      );
      const mxUuid = link.rows[0]?.provider_workspace_id;
      if (mxUuid) {
        mixpostSync = await syncPlanToMixpost(mxUuid, plan as 'starter' | 'growth' | 'business' | 'unlimited');
      }
    } catch (err) {
      logger.warn({ err }, 'Mixpost plan sync failed');
      mixpostSync = { status: 'failed', detail: err instanceof Error ? err.message.slice(0, 120) : 'sync failed' };
    }
    res.json({ workspace: rows[0], mixpostSync });
  } catch (err) {
    logger.error({ err }, 'Failed to assign workspace plan');
    res.status(500).json({ error: 'Failed to assign plan' });
  }
});

// GET /workspaces/:id/limits — effective limits for one workspace:
// plan-tier defaults, per-workspace overrides, AI grant (Mixpost
// WorkspaceLimits parity, adapted: overrides live on the account row).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/workspaces/:id/limits', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const acc = await pg.query<{ plan: string; limits_override: Record<string, unknown> | null; ai_credits_grant: number | null }>(
      'SELECT COALESCE(plan, \'starter\') AS plan, limits_override, ai_credits_grant FROM accounts WHERE id = $1',
      [req.params.id],
    );
    if (acc.rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    const plan = acc.rows[0].plan;
    res.json({
      plan,
      planLimits: await getPlanLimits(pg, plan),
      override: acc.rows[0].limits_override ?? {},
      effective: await getPlanLimits(pg, plan, req.params.id),
      aiCreditsGrant: acc.rows[0].ai_credits_grant ?? 0,
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load workspace limits');
    res.status(500).json({ error: 'Failed to load workspace limits' });
  }
});

// PATCH /workspaces/:id/limits — merge per-workspace overrides.
// Body: { limits: { channels: 3 | null | "", features?: [...] } }
//   number -> set override, null -> override to unlimited, "" -> clear override (inherit plan).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.patch('/workspaces/:id/limits', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { limits } = req.body as { limits?: Record<string, unknown> };
  if (!limits || typeof limits !== 'object') {
    res.status(422).json({ error: 'limits object is required' });
    return;
  }
  try {
    const acc = await pg.query<{ limits_override: Record<string, unknown> | null }>(
      'SELECT limits_override FROM accounts WHERE id = $1',
      [req.params.id],
    );
    if (acc.rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    const next: Record<string, unknown> = { ...(acc.rows[0].limits_override ?? {}) };
    for (const [key, value] of Object.entries(limits)) {
      if (key === 'features') {
        if (Array.isArray(value)) next.features = value.filter((f) => typeof f === 'string');
        continue;
      }
      if (!(LIMIT_KEYS as readonly string[]).includes(key)) continue;
      if (value === '') delete next[key];
      else if (value === null) next[key] = null;
      else {
        const n = Number(value);
        if (Number.isFinite(n) && n >= 0) next[key] = Math.trunc(n);
      }
    }
    await pg.query('UPDATE accounts SET limits_override = $2::jsonb, updated_at = NOW() WHERE id = $1', [
      req.params.id,
      JSON.stringify(next),
    ]);
    invalidatePlanLimitsCache();
    logger.info({ actor: req.auth!.userId, workspaceId: req.params.id, override: next }, 'Workspace limit overrides updated');
    const planRes = await pg.query<{ plan: string }>("SELECT COALESCE(plan, 'starter') AS plan FROM accounts WHERE id = $1", [req.params.id]);
    res.json({ override: next, effective: await getPlanLimits(pg, planRes.rows[0]?.plan ?? 'starter', req.params.id) });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to update workspace limits');
    res.status(500).json({ error: 'Failed to update workspace limits' });
  }
});

// PATCH /workspaces/:id/ai-credits — extra monthly AI credits granted on
// top of the effective limit (Mixpost AICredits balance parity).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.patch('/workspaces/:id/ai-credits', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const grant = Number((req.body as { grant?: unknown }).grant);
  if (!Number.isFinite(grant) || grant < 0) {
    res.status(422).json({ error: 'grant must be a non-negative number' });
    return;
  }
  try {
    const { rows } = await pg.query<{ id: string; ai_credits_grant: number }>(
      'UPDATE accounts SET ai_credits_grant = $2, updated_at = NOW() WHERE id = $1 RETURNING id, ai_credits_grant',
      [req.params.id, Math.trunc(grant)],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    invalidatePlanLimitsCache();
    logger.info({ actor: req.auth!.userId, workspaceId: req.params.id, grant }, 'Workspace AI credits grant updated');
    res.json({ workspace: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to update AI credits grant');
    res.status(500).json({ error: 'Failed to update AI credits grant' });
  }
});

// POST /workspaces/:id/trial-end {endsAt} + POST /workspaces/:id/end-trial
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.post('/workspaces/:id/trial-end', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { endsAt } = req.body as { endsAt?: string };
  const when = endsAt ? new Date(endsAt) : null;
  if (!when || Number.isNaN(when.getTime())) {
    res.status(422).json({ error: 'endsAt must be a valid ISO date' });
    return;
  }
  try {
    const { rows } = await pg.query<{ id: string; trial_ends_at: string }>(
      'UPDATE accounts SET trial_ends_at = $2, updated_at = NOW() WHERE id = $1 RETURNING id, trial_ends_at::text AS trial_ends_at',
      [req.params.id, when.toISOString()],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    logger.info({ actor: req.auth!.userId, workspaceId: req.params.id, trialEndsAt: when.toISOString() }, 'Workspace trial end changed');
    res.json({ workspace: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to change trial end');
    res.status(500).json({ error: 'Failed to change trial end' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.post('/workspaces/:id/end-trial', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query<{ id: string; trial_ends_at: string }>(
      'UPDATE accounts SET trial_ends_at = NOW() - INTERVAL \'1 second\', updated_at = NOW() WHERE id = $1 RETURNING id, trial_ends_at::text AS trial_ends_at',
      [req.params.id],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    logger.info({ actor: req.auth!.userId, workspaceId: req.params.id }, 'Workspace trial ended now');
    res.json({ workspace: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to end trial');
    res.status(500).json({ error: 'Failed to end trial' });
  }
});

// ── Workspace memberships (Mixpost WorkspaceUsers parity, same-account) ──
// ConvoCX users each belong to one account; memberships here manage the
// workspace_members rows (role/status) for that account's users.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.post('/workspaces/:id/users', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { userId, roleKey = 'agent' } = req.body as { userId?: string; roleKey?: string };
  if (!userId) {
    res.status(422).json({ error: 'userId is required' });
    return;
  }
  const roleCheck = await pg.query<{ key: string }>(
    "SELECT key FROM roles WHERE key = $1 AND scope = 'workspace' LIMIT 1", [roleKey],
  );
  if (roleCheck.rows.length === 0) {
    res.status(422).json({ error: `Unknown workspace role: ${roleKey}` });
    return;
  }
  try {
    const acc = await pg.query<{ workspace_id: string | null }>(
      'SELECT workspace_id FROM accounts WHERE id = $1',
      [req.params.id],
    );
    if (acc.rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    const wsId = acc.rows[0].workspace_id;
    if (!wsId) {
      res.status(422).json({ error: 'Workspace is not provisioned yet' });
      return;
    }
    const user = await pg.query<{ id: string }>(
      'SELECT id FROM users WHERE id = $1 AND account_id = $2',
      [userId, req.params.id],
    );
    if (user.rows.length === 0) {
      res.status(404).json({ error: 'User not found in this workspace account' });
      return;
    }
    await pg.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
       VALUES ($1, $2, $3, 'active', NOW())
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET role_key = $3, status = 'active', updated_at = NOW()`,
      [wsId, userId, roleKey],
    );
    logger.info({ actor: req.auth!.userId, workspaceId: req.params.id, userId, roleKey }, 'Workspace member attached');
    res.status(201).json({ membership: { userId, roleKey, status: 'active' } });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to attach workspace member');
    res.status(500).json({ error: 'Failed to attach member' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.put('/workspaces/:id/users', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { userId, roleKey } = req.body as { userId?: string; roleKey?: string };
  if (!userId || !roleKey) {
    res.status(422).json({ error: 'userId and roleKey are required' });
    return;
  }
  const roleCheck = await pg.query<{ key: string }>(
    "SELECT key FROM roles WHERE key = $1 AND scope = 'workspace' LIMIT 1", [roleKey],
  );
  if (roleCheck.rows.length === 0) {
    res.status(422).json({ error: `Unknown workspace role: ${roleKey}` });
    return;
  }
  try {
    const acc = await pg.query<{ workspace_id: string | null }>(
      'SELECT workspace_id FROM accounts WHERE id = $1',
      [req.params.id],
    );
    const wsId = acc.rows[0]?.workspace_id;
    if (!wsId) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    const { rowCount } = await pg.query(
      'UPDATE workspace_members SET role_key = $3, updated_at = NOW() WHERE workspace_id = $1 AND user_id = $2',
      [wsId, userId, roleKey],
    );
    if (!rowCount) {
      res.status(404).json({ error: 'Membership not found' });
      return;
    }
    res.json({ membership: { userId, roleKey } });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to update workspace member role');
    res.status(500).json({ error: 'Failed to update member role' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.delete('/workspaces/:id/users/:userId', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const acc = await pg.query<{ workspace_id: string | null }>(
      'SELECT workspace_id FROM accounts WHERE id = $1',
      [req.params.id],
    );
    const wsId = acc.rows[0]?.workspace_id;
    if (!wsId) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    const { rowCount } = await pg.query(
      'DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
      [wsId, req.params.userId],
    );
    if (!rowCount) {
      res.status(404).json({ error: 'Membership not found' });
      return;
    }
    logger.info({ actor: req.auth!.userId, workspaceId: req.params.id, userId: req.params.userId }, 'Workspace member detached');
    res.json({ removed: true });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to detach workspace member');
    res.status(500).json({ error: 'Failed to detach member' });
  }
});

// DELETE /users/:id — super-admin user removal (never self, never super admins).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.delete('/users/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  if (req.params.id === req.auth!.userId) {
    res.status(403).json({ error: 'You cannot delete your own account' });
    return;
  }
  try {
    const sa = await pg.query<{ stage: number }>('SELECT stage FROM super_admins WHERE user_id = $1', [req.params.id]);
    if (sa.rows.length > 0) {
      res.status(409).json({ error: 'Super admins are managed in the Admin Console' });
      return;
    }
    const { rowCount } = await pg.query('DELETE FROM users WHERE id = $1', [req.params.id]);
    if (!rowCount) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    logger.info({ actor: req.auth!.userId, userId: req.params.id }, 'User deleted by super admin');
    res.json({ deleted: true });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to delete user');
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// DELETE /workspaces/:id — super-admin workspace removal (transactional;
// mirrors the self-delete cascade in workspaceManage, plus its users).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.delete('/workspaces/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  if (req.params.id === req.auth!.accountId) {
    res.status(403).json({ error: 'You cannot delete your own workspace from here — use Workspace Settings' });
    return;
  }
  if ((req.body as { confirm?: unknown } | undefined)?.confirm !== true) {
    res.status(422).json({ error: 'Send {confirm:true} to delete this workspace' });
    return;
  }
  const client = await pg.connect();
  try {
    const acc = await client.query<{ id: string }>('SELECT id FROM accounts WHERE id = $1', [req.params.id]);
    if (acc.rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    await client.query('BEGIN');
    await client.query('DELETE FROM users WHERE account_id = $1', [req.params.id]);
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
      await client.query(sql, [req.params.id]);
    }
    await client.query('COMMIT');
    logger.info({ actor: req.auth!.userId, workspaceId: req.params.id }, 'Workspace deleted by super admin');
    res.json({ deleted: true });
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error({ err }, 'Failed to delete workspace');
    res.status(500).json({ error: 'Failed to delete workspace' });
  } finally {
    client.release();
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/workspaces/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const ws = await pg.query<{ id: string; name: string; plan: string; plan_status: string; avatar_url: string | null; workspace_id: string | null; limits_override: Record<string, unknown> | null; ai_credits_grant: number | null; trial_ends_at: string | null }>(
      'SELECT id, name, COALESCE(plan, \'starter\') AS plan, plan_status, avatar_url, workspace_id, limits_override, ai_credits_grant, trial_ends_at::text AS trial_ends_at FROM accounts WHERE id = $1',
      [req.params.id],
    );
    if (ws.rows.length === 0) {
      res.status(404).json({ error: 'Workspace not found' });
      return;
    }
    const owner = await pg.query<{ display_name: string; email: string }>(
      'SELECT display_name, email FROM users WHERE account_id = $1 ORDER BY created_at ASC LIMIT 1',
      [req.params.id],
    );
    const usersList = await pg.query<{ id: string; display_name: string; email: string; role: string; created_at: string; membership_role: string | null; membership_status: string | null }>(
      `SELECT u.id, u.display_name, u.email, u.role, u.created_at::text,
              wm.role_key AS membership_role, wm.status AS membership_status
       FROM users u
       LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = (SELECT workspace_id FROM accounts WHERE id = $1)
       WHERE u.account_id = $1 ORDER BY u.created_at ASC`,
      [req.params.id],
    );
    const channelsList = await pg.query<{ id: string; name: string; platform: string; connection_status: string; created_at: string }>(
      `SELECT id, name, platform, connection_status, created_at::text FROM channels
       WHERE account_id = $1 ORDER BY created_at DESC`,
      [req.params.id],
    );
    const usage = {
      channels: channelsList.rows.length,
      members: usersList.rows.length,
      conversations: (await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM conversations WHERE account_id = $1', [req.params.id])).rows[0]?.count ?? 0,
    };
    const receipts = await pg.query<{ id: string; invoice_number: string; amount: string; tax: string; currency: string; billing_date: string }>(
      'SELECT id, invoice_number, amount::text, tax::text, currency, billing_date::text FROM enterprise_receipts WHERE account_id = $1 ORDER BY billing_date DESC LIMIT 50',
      [req.params.id],
    );
    const planLimits = await getPlanLimits(pg, ws.rows[0].plan, req.params.id);
    const extraUsage = { departments: 0, templates: 0, aiCredits: 0, storageMb: 0 };
    try {
      const wsIdForUsage = ws.rows[0].workspace_id ?? null;
      if (wsIdForUsage) {
        extraUsage.departments = (await pg.query<{ count: number }>(
          'SELECT COUNT(*)::int AS count FROM teams WHERE workspace_id = $1', [wsIdForUsage],
        )).rows[0]?.count ?? 0;
        extraUsage.aiCredits = await getAiCreditsUsed(pg, wsIdForUsage);
        extraUsage.storageMb = Math.round((await getStorageUsedBytes(pg, req.params.id, wsIdForUsage)) / 1_000_000);
      }
      extraUsage.templates = (await pg.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM message_templates WHERE account_id = $1', [req.params.id],
      )).rows[0]?.count ?? 0;
    } catch { /* usage extras are best-effort */ }
    // Linked Mixpost workspace plan (shared-subscription visibility, best-effort).
    let mixpostPlan = null as Awaited<ReturnType<typeof getMixpostWorkspacePlan>>;
    try {
      const link = await pg.query<{ provider_workspace_id: string }>(
        `SELECT sl.provider_workspace_id FROM sso_links sl JOIN users u ON u.id = sl.convox_user_id
         WHERE u.account_id = $1 AND sl.provider = 'allpost' AND sl.provider_workspace_id IS NOT NULL LIMIT 1`,
        [req.params.id],
      );
      const mxUuid = link.rows[0]?.provider_workspace_id;
      if (mxUuid) mixpostPlan = await getMixpostWorkspacePlan(mxUuid);
    } catch { /* mixpost lookup is best-effort */ }
    res.json({
      workspace: {
        id: ws.rows[0].id, name: ws.rows[0].name, plan: ws.rows[0].plan, planStatus: ws.rows[0].plan_status,
        avatarUrl: ws.rows[0].avatar_url,
        owner: owner.rows[0] ?? null,
        monthly: PLAN_MONTHLY[ws.rows[0].plan] ?? 0,
        mixpostPlan,
        limitsOverride: (ws.rows[0] as { limits_override?: Record<string, unknown> | null }).limits_override ?? {},
        aiCreditsGrant: (ws.rows[0] as { ai_credits_grant?: number | null }).ai_credits_grant ?? 0,
        trialEndsAt: (ws.rows[0] as { trial_ends_at?: string | null }).trial_ends_at ?? null,
      },
      users: usersList.rows,
      channels: channelsList.rows,
      usage: {
        channels: { used: usage.channels, limit: planLimits.channels },
        members: { used: usage.members, limit: planLimits.users },
        conversations: { used: usage.conversations, limit: planLimits.conversationsPerDay },
        departments: { used: extraUsage.departments, limit: planLimits.departments },
        templates: { used: extraUsage.templates, limit: planLimits.templates },
        aiCredits: { used: extraUsage.aiCredits, limit: planLimits.aiCredits },
        storageMb: { used: extraUsage.storageMb, limit: planLimits.storageMb },
      },
      receipts: receipts.rows,
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load enterprise workspace');
    res.status(500).json({ error: 'Failed to load workspace' });
  }
});

// ── Receipts (manual invoices; Paystack auto-receipts join later) ───────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/receipts', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const q = String(req.query.q ?? '').trim();
    const { rows } = q
      ? await pg.query<{ id: string; invoice_number: string; account_name: string | null; amount: string; tax: string; currency: string; billing_date: string }>(
          `SELECT r.id, r.invoice_number, a.name AS account_name, r.amount::text, r.tax::text, r.currency, r.billing_date::text
           FROM enterprise_receipts r LEFT JOIN accounts a ON a.id = r.account_id
           WHERE r.invoice_number ILIKE $1
           ORDER BY r.billing_date DESC, r.created_at DESC LIMIT 200`,
          [`%${q}%`],
        )
      : await pg.query<{ id: string; invoice_number: string; account_name: string | null; amount: string; tax: string; currency: string; billing_date: string }>(
          `SELECT r.id, r.invoice_number, a.name AS account_name, r.amount::text, r.tax::text, r.currency, r.billing_date::text
           FROM enterprise_receipts r LEFT JOIN accounts a ON a.id = r.account_id
           ORDER BY r.billing_date DESC, r.created_at DESC LIMIT 200`,
        );
    res.json({
      receipts: rows.map((r) => ({ id: r.id, invoiceNumber: r.invoice_number, workspace: r.account_name, amount: Number(r.amount), tax: Number(r.tax), currency: r.currency, billingDate: r.billing_date })),
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list enterprise receipts');
    res.status(500).json({ error: 'Failed to list receipts' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.post('/receipts', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { invoiceNumber, accountId, planLabel, amount, tax, currency, billingDate } = req.body as Record<string, unknown>;
  if (!invoiceNumber || amount == null) {
    res.status(422).json({ error: 'Invoice number and amount are required' });
    return;
  }
  try {
    const { rows } = await pg.query<{ id: string }>(
      `INSERT INTO enterprise_receipts (account_id, invoice_number, plan_label, amount, tax, currency, billing_date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, CURRENT_DATE), $8) RETURNING id`,
      [
        accountId ?? null, String(invoiceNumber).slice(0, 80), planLabel ? String(planLabel).slice(0, 80) : null,
        Number(amount), Number(tax ?? 0), String(currency ?? 'NGN'), billingDate ?? null, req.auth!.userId,
      ],
    );
    logger.info({ receiptId: rows[0].id, by: req.auth!.userId }, 'Enterprise receipt created');
    res.status(201).json({ receipt: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to create enterprise receipt');
    res.status(500).json({ error: 'Failed to create receipt' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/receipts/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query<{ id: string; invoice_number: string; plan_label: string | null; amount: string; tax: string; currency: string; billing_date: string; created_at: string; account_name: string | null; owner_name: string | null; owner_email: string | null; plan: string | null; plan_status: string | null }>(
      `SELECT r.id, r.invoice_number, r.plan_label, r.amount::text, r.tax::text, r.currency, r.billing_date::text, r.created_at::text,
              a.name AS account_name, u.display_name AS owner_name, u.email AS owner_email, a.plan, a.plan_status
       FROM enterprise_receipts r
       LEFT JOIN accounts a ON a.id = r.account_id
       LEFT JOIN users u ON u.account_id = a.id
       WHERE r.id = $1`,
      [req.params.id],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Receipt not found' });
      return;
    }
    res.json({ receipt: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load enterprise receipt');
    res.status(500).json({ error: 'Failed to load receipt' });
  }
});

// GET /receipts/:id/pdf — downloadable PDF receipt (Mixpost DownloadReceipt parity).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/receipts/:id/pdf', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query<{
      invoice_number: string; amount: string; tax: string; currency: string; billing_date: string;
      account_name: string | null; owner_name: string | null; owner_email: string | null;
    }>(
      `SELECT r.invoice_number, r.amount::text, r.tax::text, r.currency, r.billing_date::text,
              a.name AS account_name, u.display_name AS owner_name, u.email AS owner_email
       FROM enterprise_receipts r
       LEFT JOIN accounts a ON a.id = r.account_id
       LEFT JOIN users u ON u.id = (SELECT u2.id FROM users u2 WHERE u2.account_id = a.id ORDER BY u2.created_at ASC LIMIT 1)
       WHERE r.id = $1`,
      [req.params.id],
    );
    const r = rows[0];
    if (!r) {
      res.status(404).json({ error: 'Receipt not found' });
      return;
    }
    const PDFDocument = (await import('pdfkit')).default;
    const amount = Number(r.amount);
    const tax = Number(r.tax);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="receipt-${r.invoice_number}.pdf"`);
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    doc.pipe(res);
    doc.fontSize(20).text('Receipt', { align: 'left' });
    doc.moveDown();
    doc.fontSize(11);
    const line = (label: string, value: string) => {
      doc.font('Helvetica-Bold').text(label, { continued: true }).font('Helvetica').text(`  ${value}`);
    };
    line('Invoice', r.invoice_number);
    line('Workspace', r.account_name ?? '—');
    if (r.owner_name) line('Customer', `${r.owner_name} (${r.owner_email ?? ''})`);
    line('Billing date', new Date(r.billing_date).toLocaleDateString());
    doc.moveDown();
    line('Subtotal', `${r.currency} ${(amount - tax).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    line('Tax', `${r.currency} ${tax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    line('Total', `${r.currency} ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    doc.moveDown();
    doc.fontSize(9).fillColor('#666666').text('ConvoCX — Bluespace Marketing and Technologies LTD');
    doc.end();
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to generate receipt PDF');
    if (!res.headersSent) res.status(500).json({ error: 'Failed to generate receipt PDF' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.delete('/receipts/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rowCount } = await pg.query('DELETE FROM enterprise_receipts WHERE id = $1', [req.params.id]);
    if (!rowCount) {
      res.status(404).json({ error: 'Receipt not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to delete enterprise receipt');
    res.status(500).json({ error: 'Failed to delete receipt' });
  }
});

// ── Plans (DB-managed; /api/plans falls back to built-ins while empty) ──

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.get('/plans', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query(
      'SELECT tier, name, monthly::text, yearly::text, currency, active, recommended, sort_order, limits, monthly_discount_percent, monthly_discount_code, yearly_discount_percent, yearly_discount_code FROM enterprise_plans ORDER BY sort_order ASC, name ASC',
    );
    // Always surface the four canonical tiers so their limits are editable
    // even before an admin creates a DB override row (builtin:true rows are
    // saved via POST upsert; limits default to PLAN_LIMITS, null = unlimited).
    const BUILTINS: Record<string, { name: string; monthly: number; yearly: number; limits: Record<string, number | null> }> = {
      starter: { name: 'Starter', monthly: 0, yearly: 0, limits: { channels: 1, users: 1, conversationsPerDay: 50, departments: 1, templates: 10, aiCredits: 0, storageMb: 500, csvImportRows: 0 } },
      growth: { name: 'Growth', monthly: 7900, yearly: 79000, limits: { channels: 5, users: 5, conversationsPerDay: 500, departments: 10, templates: 100, aiCredits: 300, storageMb: 2048, csvImportRows: 1000 } },
      business: { name: 'Business', monthly: 19500, yearly: 195000, limits: { channels: null, users: null, conversationsPerDay: null, departments: null, templates: null, aiCredits: null, storageMb: null, csvImportRows: null } },
      unlimited: { name: 'Unlimited', monthly: 0, yearly: 0, limits: { channels: null, users: null, conversationsPerDay: null, departments: null, templates: null, aiCredits: null, storageMb: null, csvImportRows: null } },
    };
    const seen = new Set(rows.map((r: { tier: string }) => r.tier));
    const plans = [...rows];
    for (const [tier, b] of Object.entries(BUILTINS)) {
      if (!seen.has(tier)) {
        plans.push({
          tier, name: b.name, monthly: String(b.monthly), yearly: String(b.yearly),
          currency: 'NGN', active: true, recommended: false, sort_order: 99, limits: b.limits, builtin: true,
          monthly_discount_percent: null, monthly_discount_code: null, yearly_discount_percent: null, yearly_discount_code: null,
        });
      }
    }
    res.json({ plans });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list enterprise plans');
    res.status(500).json({ error: 'Failed to list plans' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.post('/plans', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { tier, name, monthly, yearly, active = true, recommended = false, sortOrder = 0, limits, monthlyDiscountPercent, monthlyDiscountCode, yearlyDiscountPercent, yearlyDiscountCode } = req.body as Record<string, unknown>;
  if (!tier || !name) {
    res.status(422).json({ error: 'Tier and name are required' });
    return;
  }
  try {
    const clampPct = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.trunc(n))) : null;
    };
    const { rows } = await pg.query<{ tier: string }>(
      `INSERT INTO enterprise_plans (tier, name, monthly, yearly, active, recommended, sort_order, limits, monthly_discount_percent, monthly_discount_code, yearly_discount_percent, yearly_discount_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)
       ON CONFLICT (tier) DO UPDATE SET name = $2, monthly = $3, yearly = $4, active = $5, recommended = $6, sort_order = $7, limits = COALESCE(enterprise_plans.limits, '{}'::jsonb) || $8::jsonb,
         monthly_discount_percent = COALESCE($9, enterprise_plans.monthly_discount_percent),
         monthly_discount_code = COALESCE($10, enterprise_plans.monthly_discount_code),
         yearly_discount_percent = COALESCE($11, enterprise_plans.yearly_discount_percent),
         yearly_discount_code = COALESCE($12, enterprise_plans.yearly_discount_code),
         updated_at = NOW()
       RETURNING tier`,
      [String(tier).toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30), String(name).slice(0, 60), Number(monthly ?? 0), Number(yearly ?? 0), !!active, !!recommended, Number(sortOrder ?? 0), JSON.stringify(limits ?? {}),
       clampPct(monthlyDiscountPercent), monthlyDiscountCode ? String(monthlyDiscountCode).slice(0, 100) : null,
       clampPct(yearlyDiscountPercent), yearlyDiscountCode ? String(yearlyDiscountCode).slice(0, 100) : null],
    );
    invalidatePlanLimitsCache();
    logger.info({ tier: rows[0].tier, by: req.auth!.userId }, 'Enterprise plan upserted');
    res.status(201).json({ plan: rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to upsert enterprise plan');
    res.status(500).json({ error: 'Failed to save plan' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
enterpriseRouter.patch('/plans/:tier', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const { active, recommended, monthly, yearly, limits, monthlyDiscountPercent, monthlyDiscountCode, yearlyDiscountPercent, yearlyDiscountCode } = req.body as Record<string, unknown>;
  try {
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    let i = 1;
    if (active !== undefined) { sets.push(`active = $${i++}`); values.push(!!active); }
    if (recommended !== undefined) { sets.push(`recommended = $${i++}`); values.push(!!recommended); }
    if (monthly !== undefined) { sets.push(`monthly = $${i++}`); values.push(Number(monthly)); }
    if (yearly !== undefined) { sets.push(`yearly = $${i++}`); values.push(Number(yearly)); }
    if (limits !== undefined) { sets.push(`limits = COALESCE(limits, '{}'::jsonb) || $${i++}::jsonb`); values.push(JSON.stringify(limits ?? {})); }
    const clampPct = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.trunc(n))) : null;
    };
    if (monthlyDiscountPercent !== undefined) { sets.push(`monthly_discount_percent = $${i++}`); values.push(clampPct(monthlyDiscountPercent)); }
    if (monthlyDiscountCode !== undefined) { sets.push(`monthly_discount_code = $${i++}`); values.push(monthlyDiscountCode ? String(monthlyDiscountCode).slice(0, 100) : null); }
    if (yearlyDiscountPercent !== undefined) { sets.push(`yearly_discount_percent = $${i++}`); values.push(clampPct(yearlyDiscountPercent)); }
    if (yearlyDiscountCode !== undefined) { sets.push(`yearly_discount_code = $${i++}`); values.push(yearlyDiscountCode ? String(yearlyDiscountCode).slice(0, 100) : null); }
    values.push(req.params.tier);
    const { rowCount } = await pg.query(
      `UPDATE enterprise_plans SET ${sets.join(', ')} WHERE tier = $${i++}`,
      values,
    );
    if (!rowCount) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }
    res.json({ updated: true });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to update enterprise plan');
    res.status(500).json({ error: 'Failed to update plan' });
  }
});
