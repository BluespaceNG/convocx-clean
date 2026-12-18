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
  // Runtime per-workspace module switches (workspace admin/super admin only).
  if (updates.disabledModules !== undefined) {
    const auth = req.auth!;
    const roleKey = String(auth.role ?? '');
    const canManageModules = ['workspace_admin', 'super_admin_s1', 'super_admin_s2', 'admin'].includes(roleKey)
      || (auth.permissions ?? []).includes('settings.manage');
    if (!canManageModules) {
      res.status(403).json({ error: 'Workspace admin access required to change workspace features.', code: 'MODULE_SETTINGS_FORBIDDEN' });
      return;
    }
    if (!Array.isArray(updates.disabledModules)) {
      res.status(422).json({ error: 'disabledModules must be an array of module keys.' });
      return;
    }
    const { normalizeDisabledModules } = await import('../services/workspaceModules');
    updates.disabledModules = normalizeDisabledModules(updates.disabledModules);
  }
  // Runtime per-workspace appearance: validate/sanitize before storing.
  if (updates.appearance !== undefined) {
    const raw = updates.appearance;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      res.status(422).json({ error: 'appearance must be an object' });
      return;
    }
    const a = raw as Record<string, unknown>;
    const clean: Record<string, unknown> = {};
    const hex = /^#[0-9a-fA-F]{6}$/;
    for (const key of ['primaryColor', 'accentColor'] as const) {
      if (a[key] === undefined || a[key] === null || a[key] === '') continue;
      if (typeof a[key] !== 'string' || !hex.test(a[key] as string)) {
        res.status(422).json({ error: `${key} must be a #rrggbb colour` });
        return;
      }
      clean[key] = a[key];
    }
    if (a.radius !== undefined) {
      if (!['sharp', 'default', 'rounded'].includes(String(a.radius))) {
        res.status(422).json({ error: 'radius must be sharp, default or rounded' });
        return;
      }
      clean.radius = a.radius;
    }
    if (a.density !== undefined) {
      if (!['comfortable', 'compact'].includes(String(a.density))) {
        res.status(422).json({ error: 'density must be comfortable or compact' });
        return;
      }
      clean.density = a.density;
    }
    if (a.defaultMode !== undefined && a.defaultMode !== '') {
      if (!['light', 'dark'].includes(String(a.defaultMode))) {
        res.status(422).json({ error: 'defaultMode must be light or dark' });
        return;
      }
      clean.defaultMode = a.defaultMode;
    }
    updates.appearance = clean;
  }
  // AI assistant + memory auto-reply settings.
  if (updates.aiAssistant !== undefined) {
    const raw = updates.aiAssistant;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      res.status(422).json({ error: 'aiAssistant must be an object' });
      return;
    }
    const a = raw as Record<string, unknown>;
    const allowedChannels = ['website', 'email', 'whatsapp', 'facebook', 'instagram', 'telegram'];
    const clean: Record<string, unknown> = {};
    if (a.autoReplyEnabled !== undefined) clean.autoReplyEnabled = a.autoReplyEnabled === true;
    if (a.useMemories !== undefined) clean.useMemories = a.useMemories !== false;
    if (a.useKnowledgeBase !== undefined) clean.useKnowledgeBase = a.useKnowledgeBase !== false;
    if (a.autoReplyChannels !== undefined) {
      if (!Array.isArray(a.autoReplyChannels)) {
        res.status(422).json({ error: 'autoReplyChannels must be an array' });
        return;
      }
      clean.autoReplyChannels = a.autoReplyChannels
        .map((c) => String(c))
        .filter((c) => allowedChannels.includes(c));
    }
    updates.aiAssistant = clean;
  }
  // CSAT configuration is a plan feature ('csat' toggle). Validate the
  // nested object so the survey toggle, message and agent visibility flag
  // stay bounded and typed.
  if (updates.csat !== undefined) {
    const raw = updates.csat;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      res.status(422).json({ error: 'csat must be an object' });
      return;
    }
    const c = raw as Record<string, unknown>;
    const clean: Record<string, unknown> = {};
    if (c.enabled !== undefined) clean.enabled = c.enabled === true;
    if (c.sendAfterClose !== undefined) {
      clean.sendAfterClose = c.sendAfterClose === true;
      if (clean.enabled === undefined) clean.enabled = clean.sendAfterClose;
    }
    if (c.message !== undefined) {
      if (typeof c.message !== 'string') {
        res.status(422).json({ error: 'csat.message must be text' });
        return;
      }
      clean.message = c.message.trim().slice(0, 500);
    }
    if (c.visibleToAgents !== undefined) clean.visibleToAgents = c.visibleToAgents === true;
    updates.csat = clean;
  }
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
