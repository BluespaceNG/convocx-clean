/**
 * Automation rules CRUD — inbound routing by content/tone/channel to a
 * team, agent, label, priority, or resolve. Evaluation lives in
 * services/automation.ts and runs fire-and-forget after ingest.
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { validate } from '../validation';
import { hasPermission } from '../middleware/permissions';

export const automationsRouter: Router = Router();

const ruleSchema = z.object({
  name: z.string().min(1).max(160),
  enabled: z.boolean().optional(),
  channelId: z.string().uuid().nullable().optional(),
  conditions: z.object({
    match: z.enum(['all', 'any']).optional(),
    keywords: z.array(z.string().max(80)).max(20).optional(),
    tone: z.enum(['negative', 'positive', 'neutral']).nullable().optional(),
    clauses: z.array(z.object({
      type: z.enum(['keyword', 'tone', 'channel']),
      operator: z.enum(['contains', 'not_contains', 'is', 'is_not']).optional(),
      value: z.string().max(200).optional(),
    })).max(30).optional(),
  }).optional(),
  actions: z.array(z.object({
    type: z.enum(['assign_team', 'assign_user', 'add_label', 'set_priority', 'resolve']),
    teamId: z.string().uuid().optional(),
    userId: z.string().uuid().optional(),
    labelId: z.string().uuid().optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  })).min(1),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
automationsRouter.use(authMiddleware(true));
automationsRouter.use(moduleGate('automations'));

function adminGate(req: AuthenticatedRequest, res: Response): boolean {
  if (hasPermission(req.auth, 'settings.manage')) return true;
  res.status(403).json({ error: 'Only workspace admins can manage automations' });
  return false;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
automationsRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query(
      `SELECT r.*, ch.name AS channel_name
       FROM automation_rules r LEFT JOIN channels ch ON ch.id = r.channel_id
       WHERE r.account_id = $1 AND r.workspace_id IS NOT DISTINCT FROM $2::uuid
       ORDER BY r.created_at ASC`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null],
    );
    res.json({ rules: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to list automation rules');
    res.status(500).json({ error: 'Failed to list automation rules' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
automationsRouter.post('/', validate(ruleSchema), async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  const pg = req.app.locals.pg as Pool;
  const { name, enabled, channelId, conditions, actions } = req.body as z.infer<typeof ruleSchema>;
  try {
    const { rows } = await pg.query(
      `INSERT INTO automation_rules (account_id, workspace_id, name, enabled, channel_id, conditions, actions, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8) RETURNING *`,
      [
        req.auth!.accountId, req.auth!.workspaceId ?? null, name, enabled ?? true, channelId ?? null,
        JSON.stringify(conditions ?? {}), JSON.stringify(actions), req.auth!.userId,
      ],
    );
    logger.info({ ruleId: rows[0].id, name }, 'Automation rule created');
    res.status(201).json({ rule: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to create automation rule');
    res.status(500).json({ error: 'Failed to create automation rule' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
automationsRouter.patch('/:id', validate(ruleSchema.partial()), async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  const pg = req.app.locals.pg as Pool;
  const { name, enabled, channelId, conditions, actions } = req.body as z.infer<typeof ruleSchema>;
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  if (name !== undefined) { sets.push(`name = $${i++}`); values.push(name); }
  if (enabled !== undefined) { sets.push(`enabled = $${i++}`); values.push(enabled); }
  if (channelId !== undefined) { sets.push(`channel_id = $${i++}`); values.push(channelId); }
  if (conditions !== undefined) { sets.push(`conditions = $${i++}::jsonb`); values.push(JSON.stringify(conditions)); }
  if (actions !== undefined) { sets.push(`actions = $${i++}::jsonb`); values.push(JSON.stringify(actions)); }
  if (sets.length === 0) {
    res.status(422).json({ error: 'Nothing to update' });
    return;
  }
  values.push(req.params.id, req.auth!.accountId, req.auth!.workspaceId ?? null);
  try {
    const { rows } = await pg.query(
      `UPDATE automation_rules SET ${sets.join(', ')}, updated_at = NOW()
       WHERE id = $${i} AND account_id = $${i + 1} AND workspace_id IS NOT DISTINCT FROM $${i + 2}::uuid
       RETURNING *`,
      values,
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Rule not found' });
      return;
    }
    res.json({ rule: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update automation rule');
    res.status(500).json({ error: 'Failed to update automation rule' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
automationsRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  const pg = req.app.locals.pg as Pool;
  try {
    const { rowCount } = await pg.query(
      'DELETE FROM automation_rules WHERE id = $1 AND account_id = $2',
      [req.params.id, req.auth!.accountId],
    );
    if (!rowCount) {
      res.status(404).json({ error: 'Rule not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete automation rule');
    res.status(500).json({ error: 'Failed to delete automation rule' });
  }
});
