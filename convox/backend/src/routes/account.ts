import { Router, Response } from 'express';
import { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { getPlanLimits } from '../services/planLimits';
import { logger } from '../config/logger';
import type { Db } from '../services/conversations';

export const accountRouter: Router = Router();

/** Best-effort avatar lookup — never breaks the account payload (tests and
 *  older databases may not have the column or the pool). */
async function accountAvatarUrl(pg: Pool | Db | undefined, accountId: string): Promise<string | null> {
  if (!pg) return null;
  try {
    const r = await (pg as Pool).query<{ avatar_url: string | null }>(
      'SELECT avatar_url FROM accounts WHERE id = $1',
      [accountId],
    );
    return r.rows[0]?.avatar_url ?? null;
  } catch {
    return null;
  }
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
accountRouter.use(authMiddleware(true));

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
accountRouter.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const limits = await getPlanLimits((req.app.locals.pg as Pool), auth.plan.tier);

  const createdAt = new Date(auth.createdAt);
  const trialEndsAt = new Date(createdAt.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date();
  const isTrial = auth.plan.tier === 'starter' && !auth.subscriptionCode && now < new Date(trialEndsAt);
  const trialDaysLeft = isTrial
    ? Math.max(0, Math.ceil((new Date(trialEndsAt).getTime() - now.getTime()) / (24 * 60 * 60 * 1000)))
    : 0;

  res.json({
    accountId: auth.accountId,
    accountName: auth.accountName,
    avatarUrl: await accountAvatarUrl(req.db ?? (req.app.locals.pg as Pool | undefined), auth.accountId),
    userEmail: auth.userEmail,
    role: auth.role,
    roleLabel: auth.roleLabel,
    permissions: auth.permissions,
    superAdminStage: auth.superAdminStage,
    isSuperAdmin: auth.isSuperAdmin,
    canImpersonate: auth.canImpersonate,
    impersonatedBy: auth.impersonatedBy,
    plan: {
      tier: auth.plan.tier,
      status: auth.plan.status,
    },
    limits: {
      channels: limits.channels,
      conversationsPerDay: limits.conversationsPerDay,
      users: limits.users,
      features: limits.features,
    },
    trial: isTrial ? { endsAt: trialEndsAt, daysLeft: trialDaysLeft } : null,
    nextPaymentDate: auth.nextPaymentDate,
  });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
accountRouter.get('/limits', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);

  try {
    const channelResult = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM channels WHERE id IN (
         SELECT channel_id FROM conversations c
         JOIN users u ON u.id = c.assigned_to
         WHERE u.account_id = $1 AND c.workspace_id = $2
       )`,
      [auth.accountId, auth.workspaceId ?? null],
    );
    const channelsUsed = channelResult.rows[0]?.count ?? 0;

    const conversationResult = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM conversations c
       JOIN users u ON u.id = c.assigned_to
       WHERE u.account_id = $1 AND c.workspace_id = $2 AND c.created_at > NOW() - INTERVAL '1 day'`,
      [auth.accountId, auth.workspaceId ?? null],
    );
    const conversationsUsed = conversationResult.rows[0]?.count ?? 0;

    const userResult = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM users WHERE account_id = $1`,
      [auth.accountId],
    );
    const usersUsed = userResult.rows[0]?.count ?? 0;

    const limits = await getPlanLimits((req.app.locals.pg as Pool), auth.plan.tier);

    res.json({
      plan: auth.plan.tier,
      status: auth.plan.status,
      channels: { used: channelsUsed, limit: limits.channels },
      conversationsPerDay: { used: conversationsUsed, limit: limits.conversationsPerDay },
      users: { used: usersUsed, limit: limits.users },
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch plan limits');
    res.status(500).json({ error: 'Failed to fetch plan limits' });
  }
});
