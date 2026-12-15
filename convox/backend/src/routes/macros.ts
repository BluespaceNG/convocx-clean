import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { validate } from '../validation';
import { z } from 'zod';
import { decryptCredentials } from '../utils/crypto';

export const macrosRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
macrosRouter.use(authMiddleware(true));

const macroSchema = z.object({
  name: z.string().min(1).max(200),
  replyBody: z.string().max(5000).default(''),
  actions: z.array(z.record(z.string(), z.unknown())).default([]),
});

// GET /api/macros — saved reply + action bundles.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
macrosRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query(
      'SELECT id, name, reply_body AS "replyBody", actions FROM macros WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2 ORDER BY name ASC',
      [auth.accountId, auth.workspaceId ?? null],
    );
    res.json({ macros: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to list macros');
    res.status(500).json({ error: 'Failed to list macros' });
  }
});

// POST /api/macros — create.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
macrosRouter.post('/', validate(macroSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { name, replyBody, actions } = req.body as { name: string; replyBody: string; actions: unknown[] };
    const { rows } = await pg.query(
      `INSERT INTO macros (account_id, workspace_id, name, reply_body, actions, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING id, name, reply_body AS "replyBody", actions`,
      [auth.accountId, auth.workspaceId ?? null, name, replyBody, JSON.stringify(actions), auth.userId],
    );
    res.status(201).json({ macro: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to create macro');
    res.status(500).json({ error: 'Failed to create macro' });
  }
});

// POST /api/macros/:id/run — apply to a conversation: drop-in reply + actions
// (assign / label / priority / resolve), then return the composed reply.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
macrosRouter.post('/:id/run', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { conversationId } = (req.body ?? {}) as { conversationId?: string };
    if (!conversationId) {
      res.status(422).json({ error: 'conversationId is required' });
      return;
    }
    const macro = await pg.query<{ reply_body: string; actions: Array<Record<string, unknown>> }>(
      'SELECT reply_body, actions FROM macros WHERE id = $1 AND account_id = $2',
      [req.params.id, auth.accountId],
    );
    if (!macro.rows[0]) {
      res.status(404).json({ error: 'Macro not found' });
      return;
    }
    const convo = await pg.query<{ id: string; status: string; participant_data: Record<string, unknown> }>(
      'SELECT id, status, participant_data FROM conversations WHERE id = $1 AND account_id = $2',
      [conversationId, auth.accountId],
    );
    const wasResolved = convo.rows[0]?.status === 'resolved';
    if (!convo.rows[0]) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    for (const action of macro.rows[0].actions ?? []) {
      try {
        if (action.type === 'assign' && typeof action.userId === 'string') {
          await pg.query('UPDATE conversations SET assigned_to = $1, updated_at = NOW() WHERE id = $2', [action.userId || null, conversationId]);
        } else if (action.type === 'label' && typeof action.labelId === 'string') {
          await pg.query(
            `INSERT INTO conversation_labels (conversation_id, label_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [conversationId, action.labelId],
          );
        } else if (action.type === 'priority' && typeof action.priority === 'string') {
          await pg.query('UPDATE conversations SET priority = $1, updated_at = NOW() WHERE id = $2', [action.priority, conversationId]);
        } else if (action.type === 'resolve') {
          await pg.query("UPDATE conversations SET status = 'resolved', updated_at = NOW() WHERE id = $2", [conversationId]);
        }
      } catch (inner) {
        logger.warn({ err: inner, action }, 'Macro action failed');
      }
    }
    // Macro resolve action also triggers the CSAT survey (shared hook).
    const didResolve = (macro.rows[0].actions ?? []).some((a) => a.type === 'resolve');
    if (didResolve && !wasResolved) {
      try {
        const { sendCsatOnResolve } = await import('../services/csat');
        void sendCsatOnResolve(pg, (req.app.locals as { redis?: import('redis').RedisClientType }).redis, conversationId)
          .catch(() => undefined);
      } catch { /* best-effort */ }
    }
    // Substitute {{name}} / {{firstName}} / {{email}} / {{phone}} tokens
    // from the conversation participant so saved replies arrive personalized.
    const pd = (convo.rows[0].participant_data ?? {}) as Record<string, unknown>;
    const fullName = String(pd.contactName ?? pd.name ?? '').trim();
    const replyRaw = macro.rows[0].reply_body ?? '';
    const reply = replyRaw
      .replace(/\{\{\s*first_?name\s*\}\}/gi, (fullName.split(' ')[0] || 'there'))
      .replace(/\{\{\s*name\s*\}\}/gi, fullName || 'there')
      .replace(/\{\{\s*email\s*\}\}/gi, String(pd.email ?? ''))
      .replace(/\{\{\s*phone\s*\}\}/gi, String(pd.phone ?? ''))
      .replace(/\{\{\s*current_date\s*\}\}/gi, new Date().toLocaleDateString())
      .replace(/\{\{\s*current_time\s*\}\}/gi, new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    res.json({ reply, actions: macro.rows[0].actions });
  } catch (err) {
    logger.error({ err }, 'Failed to run macro');
    res.status(500).json({ error: 'Failed to run macro' });
  }
});

// DELETE /api/macros/:id
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
macrosRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query('DELETE FROM macros WHERE id = $1 AND account_id = $2 RETURNING id', [req.params.id, auth.accountId]);
    if (!rows[0]) {
      res.status(404).json({ error: 'Macro not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete macro');
    res.status(500).json({ error: 'Failed to delete macro' });
  }
});

void decryptCredentials;
