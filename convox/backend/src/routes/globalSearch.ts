import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import type { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';

export const globalSearchRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
globalSearchRouter.use(authMiddleware(true));

export interface GlobalSearchResult {
  type: 'conversation' | 'message' | 'contact' | 'company' | 'article' | 'template' | 'campaign';
  id: string;
  title: string;
  subtitle?: string;
  meta?: string;
  conversationId?: string;
  updatedAt?: string;
}

// GET /api/search?q=&limit= — server-side global search across the workspace.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
globalSearchRouter.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limit = Math.max(1, Math.min(20, parseInt(String(req.query.limit ?? '6'), 10) || 6));
  if (q.length < 2) {
    res.json({ query: q, results: [] });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const accountId = auth.accountId;
  const workspaceId = auth.workspaceId ?? null;
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  try {
    const results: GlobalSearchResult[] = [];
    const [convos, msgs, contacts, companies, articles, templates, campaigns] = await Promise.all([
      pg.query<{ id: string; subject: string | null; status: string; channel_name: string | null; channel_platform: string | null; customer_name: string | null; participant_data: Record<string, unknown> | null; last_message_at: string | null }>(
        `SELECT c.id, c.subject, c.status, ch.name AS channel_name, ch.platform AS channel_platform,
                c.participant_data->>'name' AS customer_name, c.participant_data, c.last_message_at
         FROM conversations c LEFT JOIN channels ch ON ch.id = c.channel_id
         WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
           AND (c.subject ILIKE $3 OR c.participant_data::text ILIKE $3)
         ORDER BY c.last_message_at DESC NULLS LAST LIMIT $4`,
        [accountId, workspaceId, like, limit],
      ),
      pg.query<{ id: string; conversation_id: string; body: string | null; direction: string; created_at: string; subject: string | null; participant_data: Record<string, unknown> | null; channel_platform: string | null }>(
        `SELECT m.id, m.conversation_id, m.body, m.direction, m.created_at, c.subject, c.participant_data, ch.platform AS channel_platform
         FROM messages m JOIN conversations c ON c.id = m.conversation_id
         LEFT JOIN channels ch ON ch.id = c.channel_id
         WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
           AND COALESCE(m.is_private, false) = false AND m.body ILIKE $3
         ORDER BY m.created_at DESC LIMIT $4`,
        [accountId, workspaceId, like, limit],
      ),
      pg.query<{ id: string; name: string; email: string | null; phone: string | null; company: string | null; company_id: string | null }>(
        `SELECT ct.id, ct.name, ct.email, ct.phone, COALESCE(co.name, ct.additional_attributes->>'company') AS company, ct.company_id
         FROM contacts ct LEFT JOIN companies co ON co.id = ct.company_id
         WHERE ct.account_id = $1 AND ct.workspace_id IS NOT DISTINCT FROM $2::uuid
           AND (ct.name ILIKE $3 OR COALESCE(ct.email, '') ILIKE $3 OR COALESCE(ct.phone, '') ILIKE $3)
         ORDER BY ct.updated_at DESC NULLS LAST LIMIT $4`,
        [accountId, workspaceId, like, limit],
      ),
      pg.query<{ id: string; name: string; domain: string | null; email: string | null; phone: string | null }>(
        `SELECT co.id, co.name, co.domain, co.email, co.phone FROM companies co
         WHERE co.account_id = $1 AND co.workspace_id IS NOT DISTINCT FROM $2::uuid
           AND (co.name ILIKE $3 OR COALESCE(co.domain, '') ILIKE $3 OR COALESCE(co.email, '') ILIKE $3)
         ORDER BY co.name ASC LIMIT $4`,
        [accountId, workspaceId, like, limit],
      ),
      pg.query<{ id: string; title: string; category: string | null; updated_at: string | null }>(
        `SELECT id, title, category, updated_at FROM knowledge_articles
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND (title ILIKE $3 OR body ILIKE $3 OR COALESCE(category, '') ILIKE $3)
         ORDER BY updated_at DESC NULLS LAST LIMIT $4`,
        [accountId, workspaceId, like, limit],
      ),
      pg.query<{ id: string; name: string; platform: string | null; category: string | null; updated_at: string | null }>(
        `SELECT id, name, platform, category, updated_at FROM message_templates
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND (name ILIKE $3 OR body ILIKE $3 OR COALESCE(category, '') ILIKE $3)
         ORDER BY updated_at DESC NULLS LAST LIMIT $4`,
        [accountId, workspaceId, like, limit],
      ),
      pg.query<{ id: string; name: string; status: string | null; updated_at: string | null }>(
        `SELECT id, name, status, updated_at FROM campaigns
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND (name ILIKE $3 OR COALESCE(body, '') ILIKE $3)
         ORDER BY updated_at DESC NULLS LAST LIMIT $4`,
        [accountId, workspaceId, like, limit],
      ),
    ]);
    for (const row of convos.rows) {
      const pd = (row.participant_data ?? {}) as { name?: string; email?: string };
      const who = row.customer_name || pd.name || pd.email || 'Conversation';
      results.push({
        type: 'conversation', id: row.id,
        title: row.subject || who,
        subtitle: [who, row.channel_name || row.channel_platform, row.status].filter(Boolean).join(' · '),
        meta: row.last_message_at ?? undefined,
        conversationId: row.id,
        updatedAt: row.last_message_at ?? undefined,
      });
    }
    for (const row of msgs.rows) {
      const pd = (row.participant_data ?? {}) as { name?: string; email?: string };
      const who = pd.name || pd.email || row.subject || 'Conversation';
      const snippet = String(row.body ?? '').replace(/\s+/g, ' ').trim();
      results.push({
        type: 'message', id: row.id,
        title: snippet.slice(0, 120) || '(message)',
        subtitle: `${row.subject || who} · ${row.channel_platform || 'chat'}`,
        meta: row.created_at,
        conversationId: row.conversation_id,
        updatedAt: row.created_at,
      });
    }
    for (const row of contacts.rows) {
      results.push({
        type: 'contact', id: row.id,
        title: row.name,
        subtitle: [row.email, row.phone, row.company].filter(Boolean).join(' · ') || 'Contact',
      });
    }
    for (const row of companies.rows) {
      results.push({
        type: 'company', id: row.id,
        title: row.name,
        subtitle: [row.domain, row.email, row.phone].filter(Boolean).join(' · ') || 'Company',
      });
    }
    for (const row of articles.rows) {
      results.push({ type: 'article', id: row.id, title: row.title, subtitle: [row.category, 'Knowledge base'].filter(Boolean).join(' · '), updatedAt: row.updated_at ?? undefined });
    }
    for (const row of templates.rows) {
      results.push({ type: 'template', id: row.id, title: row.name, subtitle: [row.platform, row.category, 'Template'].filter(Boolean).join(' · '), updatedAt: row.updated_at ?? undefined });
    }
    for (const row of campaigns.rows) {
      results.push({ type: 'campaign', id: row.id, title: row.name, subtitle: [row.status, 'Campaign'].filter(Boolean).join(' · '), updatedAt: row.updated_at ?? undefined });
    }
    res.json({ query: q, results: results.slice(0, 60) });
  } catch (err) {
    logger.error({ err }, 'Global search failed');
    res.status(500).json({ error: 'Search failed' });
  }
});
