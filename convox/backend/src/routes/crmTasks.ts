import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import { AuthenticatedRequest } from '../middleware/types';
import { validate } from '../validation';
import { logger } from '../config/logger';

export const crmTasksRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
crmTasksRouter.use(authMiddleware(true));
crmTasksRouter.use(moduleGate('tasks'));

const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(255),
  notes: z.string().max(5000).nullable().optional(),
  contactId: z.string().uuid().optional(),
  companyId: z.string().uuid().optional(),
  dueAt: z.string().max(64).nullable().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  status: z.enum(['open', 'done']).optional(),
});

const patchTaskSchema = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  notes: z.string().max(5000).nullable().optional(),
  dueAt: z.string().max(64).nullable().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  status: z.enum(['open', 'done']).optional(),
});

function parseDueAt(value: string | null | undefined): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined) return { ok: true, value: null };
  if (value === null || value.trim() === '') return { ok: true, value: null };
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return { ok: false };
  return { ok: true, value: d.toISOString() };
}

async function scopedTargetExists(pg: Pool, table: 'contacts' | 'companies', id: string, accountId: string, workspaceId: string | null): Promise<boolean> {
  const sql = table === 'contacts'
    ? 'SELECT 1 FROM contacts WHERE id = $1::uuid AND account_id = $2 AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2) LIMIT 1'
    : 'SELECT 1 FROM companies WHERE id = $1::uuid AND account_id = $2 AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2) LIMIT 1';
  const { rows } = await pg.query(sql, [id, accountId, workspaceId]);
  return rows.length > 0;
}

// GET /api/crm/tasks?contact_id=&company_id=&status=&assigned_to=me|unassigned|<id>
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
crmTasksRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  try {
    const values: unknown[] = [auth.accountId, auth.workspaceId ?? null];
    const conditions: string[] = ['t.account_id = $1', 't.workspace_id IS NOT DISTINCT FROM $2::uuid'];
    let i = 3;
    const contactId = typeof req.query.contact_id === 'string' ? req.query.contact_id.trim() : '';
    const companyId = typeof req.query.company_id === 'string' ? req.query.company_id.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const assignedRaw = typeof req.query.assigned_to === 'string' ? req.query.assigned_to.trim() : '';
    if (contactId) { conditions.push(`t.contact_id = $${i++}::uuid`); values.push(contactId); }
    if (companyId) { conditions.push(`t.company_id = $${i++}::uuid`); values.push(companyId); }
    if (status) { conditions.push(`t.status = $${i++}`); values.push(status); }
    if (assignedRaw === 'me') { conditions.push(`t.assigned_to = $${i++}::uuid`); values.push(auth.userId); }
    else if (assignedRaw === 'unassigned') { conditions.push('t.assigned_to IS NULL'); }
    else if (assignedRaw) { conditions.push(`t.assigned_to = $${i++}::uuid`); values.push(assignedRaw); }
    const limit = Math.max(1, Math.min(250, parseInt(String(req.query.limit ?? '100'), 10) || 100));
    values.push(limit);
    const { rows } = await pg.query(
      `SELECT t.*, ct.name AS contact_name, co.name AS company_name, u.display_name AS assigned_to_name
       FROM crm_tasks t
       LEFT JOIN contacts ct ON ct.id = t.contact_id
       LEFT JOIN companies co ON co.id = t.company_id
       LEFT JOIN users u ON u.id = t.assigned_to
       WHERE ${conditions.join(' AND ')}
       ORDER BY (t.status = 'done') ASC, t.due_at ASC NULLS LAST, t.created_at DESC
       LIMIT $${i}`,
      values,
    );
    res.json({ tasks: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to list CRM tasks');
    res.status(500).json({ error: 'Failed to list tasks' });
  }
});

// POST /api/crm/tasks — create a task/follow-up linked to a contact or company.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
crmTasksRouter.post('/', validate(createTaskSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  const body = req.body as {
    title: string; notes?: string | null; contactId?: string; companyId?: string;
    dueAt?: string | null; priority?: string; assignedTo?: string | null; status?: string;
  };
  const due = parseDueAt(body.dueAt);
  if (!due.ok) {
    res.status(422).json({ error: 'dueAt must be a valid date/time' });
    return;
  }
  if (body.contactId && !(await scopedTargetExists(pg, 'contacts', body.contactId, auth.accountId, auth.workspaceId ?? null))) {
    res.status(404).json({ error: 'Contact not found' });
    return;
  }
  if (body.companyId && !(await scopedTargetExists(pg, 'companies', body.companyId, auth.accountId, auth.workspaceId ?? null))) {
    res.status(404).json({ error: 'Company not found' });
    return;
  }
  try {
    const assignee = body.assignedTo !== undefined ? body.assignedTo : auth.userId;
    const status = body.status ?? 'open';
    const { rows } = await pg.query(
      `INSERT INTO crm_tasks (
         account_id, workspace_id, contact_id, company_id, title, notes, due_at,
         status, priority, assigned_to, created_by, completed_at
       ) VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7, $8::varchar, $9, $10::uuid, $11::uuid,
         CASE WHEN $8::varchar = 'done' THEN NOW() ELSE NULL END)
       RETURNING *`,
      [
        auth.accountId, auth.workspaceId ?? null, body.contactId ?? null, body.companyId ?? null,
        body.title.trim().slice(0, 255), body.notes?.trim() || null, due.value,
        status, body.priority ?? 'normal', assignee ?? null, auth.userId,
      ],
    );
    res.status(201).json({ task: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to create CRM task');
    res.status(500).json({ error: 'Failed to create task' });
  }
});

// PATCH /api/crm/tasks/:id — edit, complete/reopen or reassign a task.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
crmTasksRouter.patch('/:id', validate(patchTaskSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  const body = req.body as {
    title?: string; notes?: string | null; dueAt?: string | null;
    priority?: string; assignedTo?: string | null; status?: string;
  };
  const due = parseDueAt(body.dueAt);
  if (!due.ok) {
    res.status(422).json({ error: 'dueAt must be a valid date/time' });
    return;
  }
  const sets: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [req.params.id, auth.accountId, auth.workspaceId ?? null];
  let i = 4;
  if (body.title !== undefined) { sets.push(`title = $${i++}`); values.push(body.title.trim().slice(0, 255)); }
  if (body.notes !== undefined) { sets.push(`notes = $${i++}`); values.push(body.notes?.trim() || null); }
  if (body.dueAt !== undefined) { sets.push(`due_at = $${i++}`); values.push(due.value); }
  if (body.priority !== undefined) { sets.push(`priority = $${i++}`); values.push(body.priority); }
  if (body.assignedTo !== undefined) { sets.push(`assigned_to = $${i++}::uuid`); values.push(body.assignedTo); }
  if (body.status !== undefined) {
    const p = i++;
    sets.push(`status = $${p}::varchar`);
    sets.push(`completed_at = CASE WHEN $${p}::varchar = 'done' THEN COALESCE(completed_at, NOW()) ELSE NULL END`);
    values.push(body.status);
  }
  try {
    const { rows } = await pg.query(
      `UPDATE crm_tasks SET ${sets.join(', ')}
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
       RETURNING *`,
      values,
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    res.json({ task: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update CRM task');
    res.status(500).json({ error: 'Failed to update task' });
  }
});

// DELETE /api/crm/tasks/:id
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
crmTasksRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  try {
    const { rowCount } = await pg.query(
      'DELETE FROM crm_tasks WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    if (rowCount === 0) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete CRM task');
    res.status(500).json({ error: 'Failed to delete task' });
  }
});
