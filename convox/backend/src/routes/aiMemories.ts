/**
 * AI customer memories API: list/create/patch/delete memories and learn from
 * chats, calls or free text. Memories feed widget AI, inbox auto-replies and
 * call summaries; they can be inspected and corrected by admins in the AI
 * Assistant page and contact preview.
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import { AuthenticatedRequest } from '../middleware/types';
import { validate } from '../validation';
import { logger } from '../config/logger';
import {
  MEMORY_KINDS,
  saveMemory,
  extractMemoriesFromText,
  extractMemoriesFromConversation,
  extractMemoriesFromContactChats,
} from '../services/aiMemory';

export const aiMemoriesRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiMemoriesRouter.use(authMiddleware(true));
aiMemoriesRouter.use(moduleGate('ai'));

const kindSchema = z.enum(MEMORY_KINDS);

const createMemorySchema = z.object({
  content: z.string().trim().min(1).max(2000),
  kind: kindSchema.optional(),
  contactId: z.string().uuid().nullable().optional(),
  companyId: z.string().uuid().nullable().optional(),
  conversationId: z.string().uuid().nullable().optional(),
  callId: z.string().uuid().nullable().optional(),
  confidence: z.number().min(0.1).max(1).optional(),
});

const patchMemorySchema = z.object({
  content: z.string().trim().min(1).max(2000).optional(),
  kind: kindSchema.optional(),
  active: z.boolean().optional(),
});

const learnSchema = z.object({
  contactId: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(),
  callId: z.string().uuid().optional(),
  text: z.string().max(60000).optional(),
  source: z.enum(['chat', 'call', 'note', 'import']).optional(),
});

// GET /api/ai/memories?contact_id=&company_id=&limit=
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiMemoriesRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  try {
    const values: unknown[] = [auth.accountId, auth.workspaceId ?? null];
    const conditions: string[] = ['m.account_id = $1', 'm.workspace_id IS NOT DISTINCT FROM $2::uuid', 'm.active = TRUE'];
    let i = 3;
    const contactId = typeof req.query.contact_id === 'string' ? req.query.contact_id.trim() : '';
    const companyId = typeof req.query.company_id === 'string' ? req.query.company_id.trim() : '';
    const source = typeof req.query.source === 'string' ? req.query.source.trim() : '';
    const kind = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (contactId) { conditions.push(`m.contact_id = $${i++}::uuid`); values.push(contactId); }
    if (companyId) { conditions.push(`m.company_id = $${i++}::uuid`); values.push(companyId); }
    if (source) { conditions.push(`m.source = $${i++}`); values.push(source); }
    if (kind) { conditions.push(`m.kind = $${i++}`); values.push(kind); }
    if (search) { conditions.push(`m.content ILIKE '%' || $${i++} || '%'`); values.push(search); }
    const limit = Math.max(1, Math.min(250, parseInt(String(req.query.limit ?? '100'), 10) || 100));
    values.push(limit);
    const { rows } = await pg.query(
      `SELECT m.*, ct.name AS contact_name, co.name AS company_name
       FROM ai_memories m
       LEFT JOIN contacts ct ON ct.id = m.contact_id
       LEFT JOIN companies co ON co.id = m.company_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY m.created_at DESC LIMIT $${i}`,
      values,
    );
    const byKind: Record<string, number> = {};
    const bySource: Record<string, number> = {};
    for (const row of rows) {
      byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
      bySource[row.source] = (bySource[row.source] ?? 0) + 1;
    }
    res.json({ memories: rows, summary: { total: rows.length, byKind, bySource } });
  } catch (err) {
    logger.error({ err }, 'Failed to list AI memories');
    res.status(500).json({ error: 'Failed to load AI memories' });
  }
});

// POST /api/ai/memories — manual memory.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiMemoriesRouter.post('/', validate(createMemorySchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const body = req.body as {
    content: string; kind?: string; contactId?: string | null; companyId?: string | null;
    conversationId?: string | null; callId?: string | null; confidence?: number;
  };
  try {
    const row = await saveMemory(pg, {
      accountId: auth.accountId, workspaceId: auth.workspaceId ?? null,
      contactId: body.contactId ?? null, companyId: body.companyId ?? null,
      conversationId: body.conversationId ?? null, callId: body.callId ?? null,
      source: 'manual', sourceId: null, kind: body.kind ?? 'fact',
      content: body.content, confidence: body.confidence ?? 0.9, createdBy: auth.userId,
    });
    if (!row) { res.status(422).json({ error: 'Could not save memory' }); return; }
    res.status(201).json({ memory: row });
  } catch (err) {
    logger.error({ err }, 'Failed to create AI memory');
    res.status(500).json({ error: 'Failed to create AI memory' });
  }
});

// PATCH /api/ai/memories/:id
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiMemoriesRouter.patch('/:id', validate(patchMemorySchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const body = req.body as { content?: string; kind?: string; active?: boolean };
  const sets: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [req.params.id, auth.accountId, auth.workspaceId ?? null];
  let i = 4;
  if (body.content !== undefined) {
    const content = body.content.replace(/\s+/g, ' ').trim().slice(0, 2000);
    const crypto = await import('crypto');
    const hash = crypto.createHash('sha256').update(content.toLowerCase()).digest('hex');
    sets.push(`content = $${i++}`, `content_hash = $${i++}`);
    values.push(content, hash);
  }
  if (body.kind !== undefined) { sets.push(`kind = $${i++}`); values.push(body.kind); }
  if (body.active !== undefined) { sets.push(`active = $${i++}`); values.push(body.active); }
  try {
    const { rows } = await pg.query(
      `UPDATE ai_memories SET ${sets.join(', ')}
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid RETURNING *`,
      values,
    );
    if (!rows[0]) { res.status(404).json({ error: 'Memory not found' }); return; }
    res.json({ memory: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update AI memory');
    res.status(500).json({ error: 'Failed to update AI memory' });
  }
});

// DELETE /api/ai/memories/:id
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiMemoriesRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  try {
    const { rowCount } = await pg.query(
      'DELETE FROM ai_memories WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    if (!rowCount) { res.status(404).json({ error: 'Memory not found' }); return; }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete AI memory');
    res.status(500).json({ error: 'Failed to delete AI memory' });
  }
});

// POST /api/ai/memories/learn — learn from a conversation, call, contact chats or text.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
aiMemoriesRouter.post('/learn', validate(learnSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const body = req.body as { contactId?: string; conversationId?: string; callId?: string; text?: string; source?: string };
  try {
    if (body.callId) {
      const callRes = await pg.query<{ id: string; account_id: string; workspace_id: string | null; contact_id: string | null }>(
        'SELECT id, account_id, workspace_id, contact_id FROM calls WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
        [body.callId, auth.accountId, auth.workspaceId ?? null],
      );
      const call = callRes.rows[0];
      if (!call) { res.status(404).json({ error: 'Call not found' }); return; }
      const tr = await pg.query<{ transcript: string | null }>('SELECT transcript FROM call_transcripts WHERE call_id = $1::uuid LIMIT 1', [call.id]);
      const text = tr.rows[0]?.transcript?.trim();
      if (!text) { res.status(422).json({ error: 'This call has no transcript to learn from yet.' }); return; }
      const result = await extractMemoriesFromText(pg, {
        accountId: auth.accountId, workspaceId: auth.workspaceId ?? null,
        contactId: call.contact_id, callId: call.id, source: 'call', sourceId: call.id, userId: auth.userId,
      }, text);
      res.json({ ...result, saved: result.memories.length });
      return;
    }
    if (body.conversationId) {
      const convo = await pg.query(
        'SELECT id FROM conversations WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
        [body.conversationId, auth.accountId, auth.workspaceId ?? null],
      );
      if (!convo.rows[0]) { res.status(404).json({ error: 'Conversation not found' }); return; }
      const result = await extractMemoriesFromConversation(pg, {
        accountId: auth.accountId, workspaceId: auth.workspaceId ?? null,
        conversationId: body.conversationId, userId: auth.userId,
      });
      res.json({ ...result, saved: result.memories.length });
      return;
    }
    if (body.text?.trim()) {
      const contactId = body.contactId ?? null;
      if (contactId) {
        const own = await pg.query('SELECT 1 FROM contacts WHERE id = $1::uuid AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2) LIMIT 1', [contactId, auth.accountId, auth.workspaceId ?? null]);
        if (!own.rows[0]) { res.status(404).json({ error: 'Contact not found' }); return; }
      }
      const result = await extractMemoriesFromText(pg, {
        accountId: auth.accountId, workspaceId: auth.workspaceId ?? null,
        contactId, source: (body.source as 'chat' | 'call' | 'note' | 'import' | undefined) ?? 'note',
        sourceId: null, userId: auth.userId,
      }, body.text);
      res.json({ ...result, saved: result.memories.length });
      return;
    }
    if (body.contactId) {
      const result = await extractMemoriesFromContactChats(pg, {
        accountId: auth.accountId, workspaceId: auth.workspaceId ?? null,
        contactId: body.contactId, userId: auth.userId,
      });
      res.json({ ...result, saved: result.memories.length });
      return;
    }
    res.status(422).json({ error: 'Provide a contactId, conversationId, callId or text to learn from.' });
  } catch (err) {
    logger.error({ err }, 'Failed to learn AI memories');
    res.status(500).json({ error: 'Failed to extract memories' });
  }
});
