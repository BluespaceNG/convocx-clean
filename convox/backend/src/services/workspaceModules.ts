/**
 * Per-workspace module visibility / disable switches.
 *
 * Workspace admins can hide optional modules (for a focused enterprise
 * deployment), and the AllPost bundle host can apply extra host-level
 * disables via ALLPOST_DISABLED_MODULES. Disabled modules disappear from
 * navigation, deep links fall back to Inbox, and their API routers return
 * 403 MODULE_DISABLED.
 */
import type { RequestHandler, Response } from 'express';
import type { Pool } from 'pg';
import { config } from '../config';
import { logger } from '../config/logger';
import { isAllPostBundleHostname } from './deploymentMode';
import type { AuthenticatedRequest } from '../middleware/types';

export const OPTIONAL_MODULES = [
  'growth', 'phone', 'ai', 'campaigns', 'automations', 'webhooks', 'knowledge',
  'templates', 'labels', 'tasks', 'reports', 'audit', 'apps',
] as const;

export type OptionalModule = typeof OPTIONAL_MODULES[number];
const MODULE_SET = new Set<string>(OPTIONAL_MODULES);

export function normalizeDisabledModules(input: unknown): OptionalModule[] {
  const raw = typeof input === 'string'
    ? (() => { try { return JSON.parse(input); } catch { return []; } })()
    : input;
  if (!Array.isArray(raw)) return [];
  const out: OptionalModule[] = [];
  for (const item of raw) {
    const key = String(item ?? '').trim().toLowerCase();
    if (MODULE_SET.has(key) && !out.includes(key as OptionalModule)) out.push(key as OptionalModule);
  }
  return out;
}

export function bundleDisabledModules(): OptionalModule[] {
  return normalizeDisabledModules(config.allpost?.disabledModules ?? []);
}

/** Workspace-configured disabled modules (ignores bundle host defaults). */
export async function getWorkspaceDisabledModules(pg: Pick<Pool, 'query'>, workspaceId: string | null): Promise<OptionalModule[]> {
  if (!workspaceId) return [];
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      `SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = 'disabledModules' LIMIT 1`,
      [workspaceId],
    );
    if (!rows[0]) return [];
    const value = typeof rows[0].value === 'string'
      ? (() => { try { return JSON.parse(rows[0].value as string); } catch { return []; } })()
      : rows[0].value;
    return normalizeDisabledModules(value);
  } catch {
    return [];
  }
}

/** Effective disabled modules = workspace setting ∪ bundle-host defaults. */
export async function getEffectiveDisabledModules(
  pg: Pick<Pool, 'query'>,
  workspaceId: string | null,
  host?: string | null,
): Promise<OptionalModule[]> {
  const disabled = new Set<OptionalModule>(await getWorkspaceDisabledModules(pg, workspaceId));
  if (isAllPostBundleHostname(host)) {
    for (const key of bundleDisabledModules()) disabled.add(key);
  }
  return [...disabled];
}

export function moduleGate(moduleKey: OptionalModule): RequestHandler {
  const handler = async (req: AuthenticatedRequest, res: Response, next: () => void): Promise<void> => {
    // Routes without an authenticated tenant (public callbacks) pass through.
    if (!req.auth) { next(); return; }
    try {
      const pg = req.app.locals.pg as Pool;
      const host = req.hostname || req.headers?.host;
      const disabled = await getEffectiveDisabledModules(pg, req.auth.workspaceId ?? null, host);
      if (disabled.includes(moduleKey)) {
        res.status(403).json({
          error: 'This feature is disabled for this workspace.',
          code: 'MODULE_DISABLED',
          module: moduleKey,
        });
        return;
      }
    } catch (err) {
      logger.warn({ err, moduleKey }, 'Module gate check failed; allowing request');
    }
    next();
  };
  return handler as unknown as RequestHandler;
}
