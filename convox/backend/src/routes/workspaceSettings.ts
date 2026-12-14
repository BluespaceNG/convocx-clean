/**
 * Workspace settings KV (workspace_settings table, migration 022).
 *
 * Workspace-scoped feature configuration: Brand Voice, AI behaviour
 * (auto-labelling, sentiment, spam, hate-speech handling), and similar
 * per-workspace toggles. GET returns every key; PATCH merges keys.
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import type { AuthenticatedRequest } from '../middleware/types';
import type { Db } from '../services/conversations';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';

export const workspaceSettingsRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
workspaceSettingsRouter.use(authMiddleware(true));

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
workspaceSettingsRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  try {
    const workspaceId = req.auth!.workspaceId;
    if (!workspaceId) {
      res.json({});
      return;
    }
    const { rows } = await pg.query<{ key: string; value: unknown }>(
      'SELECT key, value FROM workspace_settings WHERE workspace_id = $1',
      [workspaceId],
    );
    const settings: Record<string, unknown> = {};
    for (const row of rows) {
      settings[row.key] = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
    }
    res.json(settings);
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load workspace settings');
    res.status(500).json({ error: 'Failed to load workspace settings' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
workspaceSettingsRouter.patch('/', async (req: AuthenticatedRequest, res: Response) => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const updates = req.body as Record<string, unknown>;
  const workspaceId = req.auth!.workspaceId;
  if (!updates || typeof updates !== 'object') {
    res.status(400).json({ error: 'Body must be an object of key/value pairs' });
    return;
  }
  if (!workspaceId) {
    res.status(422).json({ error: 'No workspace on this session' });
    return;
  }
  // CSAT configuration is a plan feature ('csat' toggle).
  if (Object.keys(updates).some((k) => k === 'csat' || k.startsWith('csat.'))) {
    const limits = await getPlanLimits(req.app.locals.pg as Pool, req.auth!.plan.tier, req.auth!.accountId);
    if (!hasPlanFeature(limits, 'csat')) {
      res.status(402).json({ error: "The 'csat' feature is not included in your current plan. Upgrade your plan to configure CSAT surveys.", code: 'FEATURE_NOT_INCLUDED', feature: 'csat' });
      return;
    }
  }
  try {
    for (const [key, value] of Object.entries(updates)) {
      await pg.query(
        `INSERT INTO workspace_settings (workspace_id, key, value, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (workspace_id, key) DO UPDATE SET value = $3::jsonb, updated_at = NOW()`,
        [workspaceId, key.slice(0, 100), JSON.stringify(value ?? null)],
      );
    }
    res.json({ updated: true, keys: Object.keys(updates) });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to update workspace settings');
    res.status(500).json({ error: 'Failed to update workspace settings' });
  }
});

/** Read one workspace setting with a default (used by backend services). */
export async function getWorkspaceSetting<T>(
  pg: Db,
  workspaceId: string | null,
  key: string,
  fallback: T,
): Promise<T> {
  if (!workspaceId) return fallback;
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      'SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = $2',
      [workspaceId, key],
    );
    if (rows.length === 0) return fallback;
    const v = rows[0].value;
    return (typeof v === 'string' ? JSON.parse(v) : v) as T;
  } catch {
    return fallback;
  }
}
