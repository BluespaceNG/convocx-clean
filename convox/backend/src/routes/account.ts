import { Router, Response } from 'express';
import { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { getPlanLimits } from '../services/planLimits';
import { getAiCreditsUsed } from '../services/aiCredits';
import { getStorageUsedBytes } from '../services/storageUsage';
import { findLinkedMixpostWorkspace } from '../services/planResolution';
import { getMixpostWorkspacePlan } from '../services/mixpostPlanSync';
import { isAllPostBundleHostname } from '../services/deploymentMode';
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
  const limits = await getPlanLimits((req.app.locals.pg as Pool), auth.plan.tier, auth.accountId);

  const createdAt = new Date(auth.createdAt);
  // Explicit trial end (super-admin adjustable) wins over created_at + 14d.
  let explicitTrialEnd: string | null = null;
  try {
    const tr = await (req.app.locals.pg as Pool).query<{ trial_ends_at: string | null }>(
      'SELECT trial_ends_at::text AS trial_ends_at FROM accounts WHERE id = $1',
      [auth.accountId],
    );
    explicitTrialEnd = tr.rows[0]?.trial_ends_at ?? null;
  } catch { /* column may lag a deploy */ }
  const trialEndsAt = explicitTrialEnd ?? new Date(createdAt.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date();
  const isTrial = auth.plan.tier === 'starter' && !auth.subscriptionCode && now < new Date(trialEndsAt);
  const trialDaysLeft = isTrial
    ? Math.max(0, Math.ceil((new Date(trialEndsAt).getTime() - now.getTime()) / (24 * 60 * 60 * 1000)))
    : 0;

  // SSO linkage + Mixpost plan (best-effort; never breaks the account
  // payload). Only meaningful on the AllPost bundle host — standalone
  // ConvoCX billing is entirely local.
  const ssoInfo: { linked: boolean; mixpostWorkspaceUuid: string | null; mixpostPlan: Awaited<ReturnType<typeof getMixpostWorkspacePlan>> } = { linked: false, mixpostWorkspaceUuid: null, mixpostPlan: null };
  if (isAllPostBundleHostname(req.hostname || req.headers?.host)) {
    try {
      const pgAcc = req.app.locals.pg as Pool;
      const uuid = await findLinkedMixpostWorkspace(pgAcc, auth.accountId);
      if (uuid) {
        ssoInfo.linked = true;
        ssoInfo.mixpostWorkspaceUuid = uuid;
        ssoInfo.mixpostPlan = await getMixpostWorkspacePlan(uuid).catch(() => null);
      }
    } catch { /* advisory */ }
  }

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
      departments: limits.departments,
      templates: limits.templates,
      aiCredits: limits.aiCredits,
      storageMb: limits.storageMb,
      csvImportRows: limits.csvImportRows,
      features: limits.features,
    },
    trial: isTrial ? { endsAt: trialEndsAt, daysLeft: trialDaysLeft } : null,
    // Unified bundle billing: linked workspaces bill through AllPost.
    ssoLinked: ssoInfo.linked,
    mixpostWorkspaceUuid: ssoInfo.mixpostWorkspaceUuid,
    mixpostPlan: ssoInfo.mixpostPlan,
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

    const limits = await getPlanLimits((req.app.locals.pg as Pool), auth.plan.tier, auth.accountId);

    const deptResult = auth.workspaceId
      ? await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM teams WHERE workspace_id = $1', [auth.workspaceId])
      : { rows: [{ count: 0 }] };
    const tplResult = await pg.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM message_templates WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2',
      [auth.accountId, auth.workspaceId ?? null],
    );

    res.json({
      plan: auth.plan.tier,
      status: auth.plan.status,
      channels: { used: channelsUsed, limit: limits.channels },
      conversationsPerDay: { used: conversationsUsed, limit: limits.conversationsPerDay },
      users: { used: usersUsed, limit: limits.users },
      departments: { used: deptResult.rows[0]?.count ?? 0, limit: limits.departments },
      templates: { used: tplResult.rows[0]?.count ?? 0, limit: limits.templates },
      aiCredits: { used: await getAiCreditsUsed((req.app.locals.pg as Pool), auth.workspaceId), limit: limits.aiCredits },
      storageMb: { used: Math.round((await getStorageUsedBytes((req.app.locals.pg as Pool), auth.accountId, auth.workspaceId)) / 1_000_000), limit: limits.storageMb },
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch plan limits');
    res.status(500).json({ error: 'Failed to fetch plan limits' });
  }
});
