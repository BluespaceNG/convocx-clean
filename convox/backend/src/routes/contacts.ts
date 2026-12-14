import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { validate } from '../validation';
import { z } from 'zod';
import { resolveContactForConversation, mergeContacts } from '../services/contacts';

export const contactsRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.use(authMiddleware(true));

const linkSchema = z.object({
  targetContactId: z.string().min(1),
  sourceContactId: z.string().min(1),
});

const noteSchema = z.object({ body: z.string().min(1).max(5000) });

const contactPatchSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  email: z.string().email().nullable().optional(),
  phone: z.string().max(50).nullable().optional(),
  /** Chatwoot ContactInfo parity: job title, company, location and social
   *  links ride in additional_attributes (no dedicated columns). */
  title: z.string().max(255).nullable().optional(),
  company: z.string().max(255).nullable().optional(),
  location: z.string().max(255).nullable().optional(),
  avatarUrl: z.string().url().max(2048).nullable().optional(),
  socialLinks: z
    .object({
      facebook: z.string().max(255).optional(),
      twitter: z.string().max(255).optional(),
      linkedin: z.string().max(255).optional(),
      github: z.string().max(255).optional(),
    })
    .optional(),
});

// GET /api/contacts?search= — unified people across channels (aggregated identities).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const { rows } = await pg.query<{
      id: string; name: string; email: string | null; phone: string | null; avatar_url: string | null;
      channels: string[]; identities: number; conversations: number; last_activity_at: string | null;
    }>(
      `SELECT ct.id, ct.name, ct.email, ct.phone, ct.avatar_url,
        COALESCE(array_agg(DISTINCT ch.platform) FILTER (WHERE ch.platform IS NOT NULL), '{}') AS channels,
        COUNT(DISTINCT ci.id)::int AS identities,
        COUNT(DISTINCT c.id)::int AS conversations,
        MAX(c.last_message_at) AS last_activity_at
       FROM contacts ct
       LEFT JOIN contact_identities ci ON ci.contact_id = ct.id
       LEFT JOIN channels ch ON ch.id = ci.channel_id
       LEFT JOIN conversations c ON c.channel_id = ci.channel_id
         AND (c.external_id LIKE 'mixpost:%' OR c.external_id LIKE 'meta:%' OR c.external_id LIKE 'whatsapp:%' OR c.external_id LIKE 'x:%')
       WHERE (ct.workspace_id IS NOT DISTINCT FROM $2::uuid OR ct.account_id = $1)
       GROUP BY ct.id
       ORDER BY MAX(c.last_message_at) DESC NULLS LAST, ct.name ASC
       LIMIT 200`,
      [auth.accountId, auth.workspaceId ?? null],
    );
    const q = search;
    const filtered = q
      ? rows.filter((r) => [r.name, r.email ?? '', r.phone ?? ''].some((v) => v.toLowerCase().includes(q)))
      : rows;
    res.json({ contacts: filtered });
  } catch (err) {
    logger.error({ err }, 'Failed to list contacts');
    res.status(500).json({ error: 'Failed to list contacts' });
  }
});

// GET /api/contacts/for-conversation/:id — resolve + return the unified person.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/for-conversation/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const contact = await resolveContactForConversation(pg, auth.accountId, auth.workspaceId ?? null, req.params.id);
    if (!contact) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const [identRows, convoRows, noteRows] = await Promise.all([
      pg.query<{ channel_id: string | null; source_id: string; provider: string; channel_name: string | null; channel_platform: string | null; handle: string | null }>(
        `SELECT ci.channel_id, ci.source_id, ci.provider, ch.name AS channel_name, ch.platform AS channel_platform,
                (SELECT c.participant_data->>'username' FROM conversations c
                 WHERE c.account_id = $2 AND c.channel_id = ci.channel_id
                 ORDER BY c.last_message_at DESC NULLS LAST LIMIT 1) AS handle
         FROM contact_identities ci LEFT JOIN channels ch ON ch.id = ci.channel_id
         WHERE ci.contact_id = $1 ORDER BY ch.name NULLS LAST`,
        [contact.id, auth.accountId],
      ),
      pg.query<{ id: string; subject: string | null; channel_name: string | null; channel_platform: string | null; last_message_at: string | null; status: string }>(
        `SELECT c.id, c.subject, ch.name AS channel_name, ch.platform AS channel_platform, c.last_message_at, c.status
         FROM conversations c LEFT JOIN channels ch ON ch.id = c.channel_id
         WHERE c.account_id = $1 AND (
           EXISTS (SELECT 1 FROM contact_identities ci WHERE ci.contact_id = $2 AND ci.channel_id = c.channel_id)
         )
         ORDER BY c.last_message_at DESC NULLS LAST LIMIT 20`,
        [auth.accountId, contact.id],
      ),
      pg.query<{ id: string; body: string; author_id: string | null; created_at: string }>(
        'SELECT id, body, author_id, created_at FROM contact_notes WHERE contact_id = $1 ORDER BY created_at DESC LIMIT 50',
        [contact.id],
      ),
    ]);
    res.json({
      contact,
      identities: identRows.rows,
      conversations: convoRows.rows,
      notes: noteRows.rows,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to resolve contact');
    res.status(500).json({ error: 'Failed to resolve contact' });
  }
});

// POST /api/contacts/link — manual merge (Chatwoot merge parity).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.post('/link', validate(linkSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { targetContactId, sourceContactId } = req.body as { targetContactId: string; sourceContactId: string };
    const merged = await mergeContacts(pg, auth.accountId, auth.workspaceId ?? null, targetContactId, sourceContactId);
    if (!merged) {
      res.status(404).json({ error: 'One of the contacts was not found in this workspace' });
      return;
    }
    res.json({ contact: merged });
  } catch (err) {
    logger.error({ err }, 'Failed to merge contacts');
    res.status(500).json({ error: 'Failed to merge contacts' });
  }
});

// PATCH /api/contacts/:id — edit person record.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.patch('/:id', validate(contactPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { name, email, phone, title, company, location, avatarUrl, socialLinks } = req.body as {
      name?: string; email?: string | null; phone?: string | null;
      title?: string | null; company?: string | null; location?: string | null;
      avatarUrl?: string | null; socialLinks?: Record<string, string | undefined>;
    };
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [req.params.id, auth.accountId, auth.workspaceId ?? null];
    // $1=id, $2=accountId, $3=workspaceId — the first settable field is $4.
    let i = 4;
    if (name !== undefined) { sets.push(`name = $${i++}`); values.push(name.slice(0, 255)); }
    if (email !== undefined) { sets.push(`email = $${i++}`); values.push(email); }
    if (phone !== undefined) { sets.push(`phone = $${i++}`); values.push(phone); }
    if (avatarUrl !== undefined) { sets.push(`avatar_url = $${i++}`); values.push(avatarUrl); }
    if (title !== undefined || company !== undefined || location !== undefined || socialLinks !== undefined) {
      // Merge into additional_attributes (jsonb || keeps unrelated keys).
      sets.push(`additional_attributes = additional_attributes || $${i++}::jsonb`);
      values.push(JSON.stringify({
        ...(title !== undefined ? { title } : {}),
        ...(company !== undefined ? { company } : {}),
        ...(location !== undefined ? { location } : {}),
        ...(socialLinks !== undefined ? { social: socialLinks } : {}),
      }));
    }
    const { rows } = await pg.query(
      `UPDATE contacts SET ${sets.join(', ')} WHERE id = $1 AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2) RETURNING *`,
      values,
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    res.json({ contact: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update contact');
    res.status(500).json({ error: 'Failed to update contact' });
  }
});

// DELETE /api/contacts/:id — Chatwoot delete-contact parity. The contact card
// is auto-resolved from message metadata, so deleting only removes the
// CRM card + identities; future inbound recreates it.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { rowCount } = await pg.query(
      'DELETE FROM contacts WHERE id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid',
      [req.params.id, auth.workspaceId ?? null],
    );
    if (rowCount === 0) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete contact');
    res.status(500).json({ error: 'Failed to delete contact' });
  }
});

// GET /api/contacts/:id/notes + POST — contact timeline notes.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/:id/notes', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const own = await pg.query('SELECT 1 FROM contacts WHERE id = $1::uuid AND workspace_id IS NOT DISTINCT FROM $3::uuid', [req.params.id, auth.accountId, auth.workspaceId ?? null]);
    if (!own.rows[0]) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    const { rows } = await pg.query(
      'SELECT id, body, author_id, created_at FROM contact_notes WHERE contact_id = $1 ORDER BY created_at DESC LIMIT 50',
      [req.params.id],
    );
    res.json({ notes: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to list contact notes');
    res.status(500).json({ error: 'Failed to list contact notes' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.post('/:id/notes', validate(noteSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const own = await pg.query('SELECT 1 FROM contacts WHERE id = $1 AND workspace_id IS NOT DISTINCT FROM $3::uuid', [req.params.id, auth.accountId]);
    if (!own.rows[0]) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    const { rows } = await pg.query(
      'INSERT INTO contact_notes (contact_id, author_id, body) VALUES ($1::uuid, $2::uuid, $3) RETURNING id, body, author_id, created_at',
      [req.params.id, auth.userId, (req.body as { body: string }).body],
    );
    res.status(201).json({ note: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to add contact note');
    res.status(500).json({ error: 'Failed to add contact note' });
  }
});
