import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import { validate } from '../validation';
import { z } from 'zod';
import { resolveContactForConversation, mergeContacts } from '../services/contacts';
import { describeIntegrationEvent } from '../services/integrationRecords';
import { toCsv } from '../utils/csv';

export const contactsRouter: Router = Router();

async function resolveCompanyByName(
  pg: Pool,
  accountId: string,
  workspaceId: string | null,
  name: string,
): Promise<{ id: string; name: string } | null> {
  const trimmed = name.trim().slice(0, 255);
  if (!trimmed) return null;
  const existing = await pg.query<{ id: string; name: string }>(
    `SELECT id, name FROM companies
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND lower(name) = lower($3)
     LIMIT 1`,
    [accountId, workspaceId, trimmed],
  );
  if (existing.rows[0]) return existing.rows[0];
  try {
    const created = await pg.query<{ id: string; name: string }>(
      `INSERT INTO companies (account_id, workspace_id, name)
       VALUES ($1, $2, $3) RETURNING id, name`,
      [accountId, workspaceId, trimmed],
    );
    return created.rows[0] ?? null;
  } catch {
    return null;
  }
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.use(authMiddleware(true));

const linkSchema = z.object({
  targetContactId: z.string().min(1),
  sourceContactId: z.string().min(1),
});

const noteSchema = z.object({ body: z.string().min(1).max(5000) });
const LIFECYCLE_STAGES = ['lead', 'qualified', 'customer', 'churned'] as const;
const lifecycleSchema = z.enum(LIFECYCLE_STAGES);

const contactPatchSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  email: z.string().email().nullable().optional(),
  phone: z.string().max(50).nullable().optional(),
  /** Chatwoot ContactInfo parity: job title, company, location and social
   *  links ride in additional_attributes (no dedicated columns). */
  title: z.string().max(255).nullable().optional(),
  company: z.string().max(255).nullable().optional(),
  companyId: z.string().uuid().nullable().optional(),
  companyRole: z.enum(['staff', 'customer']).optional(),
  location: z.string().max(255).nullable().optional(),
  lifecycleStage: lifecycleSchema.optional(),
  ownerId: z.string().uuid().nullable().optional(),
  leadSource: z.string().max(120).nullable().optional(),
  avatarUrl: z.string().url().max(2048).nullable().optional(),
  socialLinks: z
    .object({
      facebook: z.string().max(255).optional(),
      twitter: z.string().max(255).optional(),
      linkedin: z.string().max(255).optional(),
      github: z.string().max(255).optional(),
      instagram: z.string().max(255).optional(),
      website: z.string().max(500).optional(),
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
    const lifecycle = typeof req.query.lifecycle_stage === 'string' ? req.query.lifecycle_stage.trim() : '';
    const ownerRaw = typeof req.query.owner_id === 'string' ? req.query.owner_id.trim() : '';
    const ownerFilter = ownerRaw === 'me' ? auth.userId : ownerRaw;
    const companyId = typeof req.query.company_id === 'string' ? req.query.company_id.trim() : '';
    const { rows } = await pg.query<{
      id: string; name: string; email: string | null; phone: string | null; avatar_url: string | null;
      channels: string[]; identities: number; conversations: number; last_activity_at: string | null;
      lifecycle_stage: string; owner_id: string | null; owner_name: string | null; lead_source: string | null;
      company_id: string | null; company: string | null;
    }>(
      `SELECT ct.id, ct.name, ct.email, ct.phone, ct.avatar_url,
        COALESCE(co.name, ct.additional_attributes->>'company') AS company,
        ct.company_id, ct.company_role, ct.lifecycle_stage, ct.owner_id, ct.lead_source,
        u.display_name AS owner_name,
        COALESCE(array_agg(DISTINCT ch.platform) FILTER (WHERE ch.platform IS NOT NULL), '{}') AS channels,
        COUNT(DISTINCT ci.id)::int AS identities,
        COUNT(DISTINCT c.id)::int AS conversations,
        MAX(c.last_message_at) AS last_activity_at
       FROM contacts ct
       LEFT JOIN companies co ON co.id = ct.company_id
       LEFT JOIN users u ON u.id = ct.owner_id
       LEFT JOIN contact_identities ci ON ci.contact_id = ct.id
       LEFT JOIN channels ch ON ch.id = ci.channel_id
       LEFT JOIN conversations c ON c.channel_id = ci.channel_id
         AND (c.external_id LIKE 'mixpost:%' OR c.external_id LIKE 'meta:%' OR c.external_id LIKE 'whatsapp:%' OR c.external_id LIKE 'x:%')
       WHERE (ct.workspace_id IS NOT DISTINCT FROM $2::uuid OR ct.account_id = $1)
       GROUP BY ct.id, co.name, u.display_name
       ORDER BY MAX(c.last_message_at) DESC NULLS LAST, ct.name ASC
       LIMIT 200`,
      [auth.accountId, auth.workspaceId ?? null],
    );
    const q = search;
    const filtered = rows.filter((r) => {
      if (q && ![r.name, r.email ?? '', r.phone ?? '', r.company ?? ''].some((v) => v.toLowerCase().includes(q))) return false;
      if (lifecycle && r.lifecycle_stage !== lifecycle) return false;
      if (ownerFilter === 'unassigned' && r.owner_id) return false;
      if (ownerFilter && ownerFilter !== 'unassigned' && r.owner_id !== ownerFilter) return false;
      if (companyId && r.company_id !== companyId) return false;
      return true;
    });
    res.json({ contacts: filtered });
  } catch (err) {
    logger.error({ err }, 'Failed to list contacts');
    res.status(500).json({ error: 'Failed to list contacts' });
  }
});

// POST /api/contacts/import — bulk CSV import (rows parsed client-side):
// dedupes against existing contacts by email/phone and inserts the rest.
// Only creates CRM records — no conversations are created, so the inbox
// stays clean until someone actually messages.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.post('/import', validate(z.object({
  contacts: z.array(z.object({
    name: z.string().max(255).optional(),
    email: z.string().max(320).optional(),
    phone: z.string().max(60).optional(),
  })).min(1, 'No contacts in file').max(5000),
})), async (req: AuthenticatedRequest, res: Response) => {
  const pg: Pool = req.app.locals.pg as Pool;
  const auth = req.auth!;
  const rows = (req.body as { contacts: Array<{ name?: string; email?: string; phone?: string }> }).contacts;
  const limits = await getPlanLimits(pg, auth.plan.tier, auth.accountId);
  if (!hasPlanFeature(limits, 'csv_import')) {
    res.status(402).json({
      error: "CSV contact import is not included in your current plan. Upgrade your plan to import contacts in bulk.",
      code: 'FEATURE_NOT_INCLUDED', feature: 'csv_import',
    });
    return;
  }
  try {
    const monthUsed = await pg.query<{ used: number }>(
      `SELECT COALESCE(SUM(row_count), 0)::int AS used FROM csv_import_usage
       WHERE workspace_id IS NOT DISTINCT FROM $2::uuid AND account_id = $1
         AND created_at >= date_trunc('month', NOW())`,
      [auth.accountId, auth.workspaceId ?? null],
    ).catch(() => ({ rows: [{ used: 0 }] }));
    const usedRows = monthUsed.rows[0]?.used ?? 0;
    if (limits.csvImportRows !== Infinity && usedRows + rows.length > limits.csvImportRows) {
      res.status(402).json({
        error: `Your plan allows ${limits.csvImportRows.toLocaleString()} CSV-imported rows per workspace each month (${usedRows.toLocaleString()} used; this file has ${rows.length.toLocaleString()}). Upgrade your plan or split the file.`,
        code: 'PLAN_CSV_IMPORT_LIMIT', limit: limits.csvImportRows, used: usedRows, requested: rows.length,
      });
      return;
    }
    let imported = 0;
    let skipped = 0;
    const wsId = auth.workspaceId ?? null;
    for (const row of rows) {
      const email = row.email?.trim().toLowerCase().slice(0, 320) || null;
      const phone = row.phone?.trim().slice(0, 60) || null;
      const name = row.name?.trim().slice(0, 255) || email || phone || null;
      if (!email && !phone) { skipped += 1; continue; }
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { skipped += 1; continue; }
      const exists = await pg.query<{ id: string }>(
        `SELECT id FROM contacts
         WHERE (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $1)
           AND (($2::text IS NOT NULL AND LOWER(email) = $2::text)
                OR ($4::text IS NOT NULL AND regexp_replace(COALESCE(phone,''), '\\D', '', 'g') = regexp_replace($4::text, '\\D', '', 'g')))
         LIMIT 1`,
        [auth.accountId, email, wsId, phone],
      );
      if (exists.rows.length > 0) { skipped += 1; continue; }
      await pg.query(
        `INSERT INTO contacts (account_id, workspace_id, name, email, phone) VALUES ($1, $2, $3, $4, $5)`,
        [auth.accountId, wsId, name ?? 'Contact', email, phone],
      );
      imported += 1;
    }
    await pg.query(
      `INSERT INTO csv_import_usage (account_id, workspace_id, row_count, imported_count, created_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [auth.accountId, auth.workspaceId ?? null, rows.length, imported, auth.userId],
    ).catch(() => undefined);
    logger.info({ actor: auth.userId, imported, skipped }, 'Contacts CSV import completed');
    res.status(201).json({
      imported, skipped, total: rows.length,
      ...(limits.csvImportRows !== Infinity ? { remaining: Math.max(0, limits.csvImportRows - usedRows - rows.length), limit: limits.csvImportRows } : {}),
    });
  } catch (err) {
    logger.error({ err }, 'Contacts CSV import failed');
    res.status(500).json({ error: 'Failed to import contacts' });
  }
});

// GET /api/contacts/export?search= — downloadable CSV of workspace contacts.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/export', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  try {
    const { rows } = await pg.query<Record<string, unknown>>(
      `SELECT ct.id, ct.name, ct.email, ct.phone,
              COALESCE(co.name, ct.additional_attributes->>'company') AS company,
              ct.company_role, ct.lifecycle_stage, ct.owner_id,
              u.display_name AS owner_name, ct.lead_source,
              ct.additional_attributes->>'title' AS title,
              ct.additional_attributes->>'location' AS location,
              ct.additional_attributes->>'social' AS social,
              ct.created_at
       FROM contacts ct
       LEFT JOIN companies co ON co.id = ct.company_id
       LEFT JOIN users u ON u.id = ct.owner_id
       WHERE (ct.workspace_id IS NOT DISTINCT FROM $2::uuid OR ct.account_id = $1)
         AND ($3::text = '' OR ct.name ILIKE '%' || $3 || '%' OR COALESCE(ct.email, '') ILIKE '%' || $3 || '%'
              OR COALESCE(ct.phone, '') ILIKE '%' || $3 || '%')
       ORDER BY ct.created_at DESC LIMIT 10000`,
      [auth.accountId, auth.workspaceId ?? null, search],
    );
    const csv = toCsv([
      { key: 'id', label: 'id' }, { key: 'name', label: 'name' }, { key: 'email', label: 'email' },
      { key: 'phone', label: 'phone' }, { key: 'company', label: 'company' },
      { key: 'company_role', label: 'company_role' }, { key: 'lifecycle_stage', label: 'lifecycle_stage' },
      { key: 'owner_id', label: 'owner_id' }, { key: 'owner_name', label: 'owner_name' },
      { key: 'lead_source', label: 'lead_source' }, { key: 'title', label: 'title' },
      { key: 'location', label: 'location' }, { key: 'social', label: 'social_links' },
      { key: 'created_at', label: 'created_at' },
    ], rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="contacts.csv"');
    res.send(csv);
  } catch (err) {
    logger.error({ err }, 'Failed to export contacts');
    res.status(500).json({ error: 'Failed to export contacts' });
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
                   AND c.participant_data ? 'username'
                   AND (c.participant_data->>'providerId' = ci.source_id OR c.external_id LIKE '%:' || ci.source_id)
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

// GET /api/contacts/duplicates — possible duplicate people (same email or
// phone across separate contact rows) with one-click merge targets.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/duplicates', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query<{
      match_on: string; match_value: string; id: string; name: string;
      email: string | null; phone: string | null; conversations: number;
    }>(
      `WITH dupes AS (
         SELECT 'email' AS match_on, lower(email) AS match_value FROM contacts
         WHERE email IS NOT NULL AND email <> '' AND (workspace_id IS NOT DISTINCT FROM $2::uuid OR account_id = $1)
         GROUP BY lower(email) HAVING COUNT(*) > 1
         UNION ALL
         SELECT 'phone', regexp_replace(phone, '\\D', '', 'g') FROM contacts
         WHERE phone IS NOT NULL AND regexp_replace(phone, '\\D', '', 'g') <> ''
           AND (workspace_id IS NOT DISTINCT FROM $2::uuid OR account_id = $1)
         GROUP BY regexp_replace(phone, '\\D', '', 'g') HAVING COUNT(*) > 1
       )
       SELECT d.match_on, d.match_value, c.id, c.name, c.email, c.phone,
              (SELECT COUNT(*)::int FROM conversations c2
               WHERE c2.account_id = $1 AND EXISTS (
                 SELECT 1 FROM contact_identities ci WHERE ci.contact_id = c.id AND ci.channel_id = c2.channel_id
               )) AS conversations
       FROM dupes d
       JOIN contacts c ON (
         (d.match_on = 'email' AND lower(c.email) = d.match_value) OR
         (d.match_on = 'phone' AND regexp_replace(c.phone, '\\D', '', 'g') = d.match_value)
       )
       WHERE c.account_id = $1
       ORDER BY d.match_on, d.match_value, c.created_at ASC
       LIMIT 200`,
      [auth.accountId, auth.workspaceId ?? null],
    );
    const groups = new Map<string, { matchOn: string; value: string; contacts: Array<{ id: string; name: string; email: string | null; phone: string | null; conversations: number }> }>();
    for (const r of rows) {
      const key = `${r.match_on}:${r.match_value}`;
      const g = groups.get(key) ?? { matchOn: r.match_on, value: r.match_value, contacts: [] };
      g.contacts.push({ id: r.id, name: r.name, email: r.email, phone: r.phone, conversations: r.conversations });
      groups.set(key, g);
    }
    res.json({ duplicates: [...groups.values()].filter((g) => g.contacts.length > 1).slice(0, 20) });
  } catch (err) {
    logger.error({ err }, 'Failed to list duplicate contacts');
    res.status(500).json({ error: 'Failed to list duplicates' });
  }
});

// GET /api/contacts/:id/integration-events — connected app records linked
// to this person (orders, line-item products, payments, refunds …). Uses
// the integration_events.contact_id link written by the webhook sink, so
// the CRM card and the in-thread Business context panel show the same data.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/:id/integration-events', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const own = await pg.query<{ id: string; name: string; email: string | null; phone: string | null }>(
      `SELECT id, name, email, phone FROM contacts
       WHERE id = $1::uuid AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2::uuid)
       LIMIT 1`,
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    const contact = own.rows[0];
    if (!contact) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    const { rows } = await pg.query<{
      id: string; provider: string; event_type: string | null; payload: string | null; created_at: string;
    }>(
      `SELECT e.id, e.provider, e.event_type, e.payload, e.created_at
       FROM integration_events e
       WHERE e.account_id = $1 AND e.contact_id = $2::uuid
       ORDER BY e.created_at DESC LIMIT 40`,
      [auth.accountId, contact.id],
    );
    res.json({
      contact,
      events: rows.map((row) => ({
        ...row,
        record: describeIntegrationEvent(row.provider, row.event_type, row.payload),
      })),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load contact integration events');
    res.status(500).json({ error: 'Failed to load app records' });
  }
});

// POST /api/contacts — create a CRM contact manually.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.post('/', validate(z.object({
  name: z.string().min(1).max(255),
  email: z.string().email().max(320).optional(),
  phone: z.string().max(60).optional(),
  title: z.string().max(255).optional(),
  company: z.string().max(255).optional(),
  companyRole: z.enum(['staff', 'customer']).optional(),
  location: z.string().max(255).optional(),
  lifecycleStage: lifecycleSchema.optional(),
  ownerId: z.string().uuid().nullable().optional(),
  leadSource: z.string().max(120).nullable().optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  const { name, email, phone, title, company, companyRole, location, lifecycleStage, ownerId, leadSource } = req.body as {
    name: string; email?: string; phone?: string; title?: string; company?: string; companyRole?: 'staff' | 'customer'; location?: string;
    lifecycleStage?: string; ownerId?: string | null; leadSource?: string | null;
  };
  try {
    const companyRecord = company?.trim() ? await resolveCompanyByName(pg, auth.accountId, auth.workspaceId ?? null, company) : null;
    const attrs: Record<string, unknown> = {};
    if (title?.trim()) attrs.title = title.trim();
    if (location?.trim()) attrs.location = location.trim();
    if (companyRecord) attrs.company = companyRecord.name;
    else if (company?.trim()) attrs.company = company.trim().slice(0, 255);
    const { rows } = await pg.query(
      `INSERT INTO contacts (
         account_id, workspace_id, name, email, phone, company_id, company_role,
         lifecycle_stage, owner_id, lead_source, additional_attributes
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid, $10, $11::jsonb) RETURNING *`,
      [
        auth.accountId,
        auth.workspaceId ?? null,
        name.trim().slice(0, 255),
        email?.toLowerCase().trim() || null,
        phone?.trim() || null,
        companyRecord?.id ?? null,
        companyRole ?? 'customer',
        lifecycleStage ?? 'lead',
        ownerId ?? null,
        leadSource?.trim() || null,
        JSON.stringify(attrs),
      ],
    );
    res.status(201).json({ contact: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to create contact');
    res.status(500).json({ error: 'Failed to create contact' });
  }
});

// GET /api/contacts/:id — full CRM record (identities, conversations, notes).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const own = await pg.query(
      'SELECT * FROM contacts WHERE id = $1::uuid AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2)',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    if (!own.rows[0]) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    const [identRows, convoRows, noteRows] = await Promise.all([
      pg.query<{ channel_id: string | null; source_id: string; provider: string; channel_name: string | null; channel_platform: string | null; handle: string | null }>(
        `SELECT ci.channel_id, ci.source_id, ci.provider, ch.name AS channel_name, ch.platform AS channel_platform,
                (SELECT c.participant_data->>'username' FROM conversations c
                 WHERE c.account_id = $2 AND c.channel_id = ci.channel_id
                   AND c.participant_data ? 'username'
                   AND (c.participant_data->>'providerId' = ci.source_id OR c.external_id LIKE '%:' || ci.source_id)
                 ORDER BY c.last_message_at DESC NULLS LAST LIMIT 1) AS handle
         FROM contact_identities ci LEFT JOIN channels ch ON ch.id = ci.channel_id
         WHERE ci.contact_id = $1 ORDER BY ch.name NULLS LAST`,
        [req.params.id, auth.accountId],
      ),
      pg.query<{ id: string; subject: string | null; channel_name: string | null; channel_platform: string | null; last_message_at: string | null; status: string }>(
        `SELECT c.id, c.subject, ch.name AS channel_name, ch.platform AS channel_platform, c.last_message_at, c.status
         FROM conversations c LEFT JOIN channels ch ON ch.id = c.channel_id
         WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid AND EXISTS (
           SELECT 1 FROM contact_identities ci WHERE ci.contact_id = $3 AND ci.channel_id = c.channel_id
         )
         ORDER BY c.last_message_at DESC NULLS LAST LIMIT 20`,
        [auth.accountId, auth.workspaceId ?? null, req.params.id],
      ),
      pg.query<{ id: string; body: string; author_id: string | null; created_at: string }>(
        'SELECT id, body, author_id, created_at FROM contact_notes WHERE contact_id = $1 ORDER BY created_at DESC LIMIT 50',
        [req.params.id],
      ),
    ]);
    res.json({ contact: own.rows[0], identities: identRows.rows, conversations: convoRows.rows, notes: noteRows.rows });
  } catch (err) {
    logger.error({ err }, 'Failed to load contact');
    res.status(500).json({ error: 'Failed to load contact' });
  }
});

// POST /api/contacts/bulk — bulk update lifecycle/owner/source or delete.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.post('/bulk', validate(z.object({
  contactIds: z.array(z.string().uuid()).min(1).max(500),
  action: z.enum(['update', 'delete']).optional(),
  lifecycleStage: lifecycleSchema.optional(),
  ownerId: z.string().uuid().nullable().optional(),
  leadSource: z.string().max(120).nullable().optional(),
  companyRole: z.enum(['staff', 'customer']).optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  const body = req.body as {
    contactIds: string[]; action?: 'update' | 'delete';
    lifecycleStage?: string; ownerId?: string | null; leadSource?: string | null;
    companyRole?: 'staff' | 'customer';
  };
  const wsId = auth.workspaceId ?? null;
  try {
    if (body.action === 'delete') {
      const { rowCount } = await pg.query(
        `DELETE FROM contacts
         WHERE id = ANY($1::uuid[]) AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2)`,
        [body.contactIds, auth.accountId, wsId],
      );
      res.json({ deleted: rowCount ?? 0 });
      return;
    }
    const hasOwner = body.ownerId !== undefined;
    const hasLead = body.leadSource !== undefined;
    if (body.lifecycleStage === undefined && !hasOwner && !hasLead && body.companyRole === undefined) {
      res.status(422).json({ error: 'Choose a field to update' });
      return;
    }
    const { rows } = await pg.query(
      `UPDATE contacts SET
         lifecycle_stage = COALESCE($4::text, lifecycle_stage),
         owner_id = CASE WHEN $5::boolean THEN $6::uuid ELSE owner_id END,
         lead_source = CASE WHEN $7::boolean THEN $8::text ELSE lead_source END,
         company_role = COALESCE($9::text, company_role),
         updated_at = NOW()
       WHERE id = ANY($1::uuid[]) AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2)
       RETURNING id, name, lifecycle_stage, owner_id, lead_source, company_role`,
      [
        body.contactIds, auth.accountId, wsId,
        body.lifecycleStage ?? null, hasOwner, hasOwner ? body.ownerId ?? null : null,
        hasLead, hasLead ? body.leadSource ?? null : null, body.companyRole ?? null,
      ],
    );
    res.json({ updated: rows.length, contacts: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to bulk update contacts');
    res.status(500).json({ error: 'Failed to update contacts' });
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
    const { name, email, phone, title, company, companyId, companyRole, location, avatarUrl, socialLinks, lifecycleStage, ownerId, leadSource } = req.body as {
      name?: string; email?: string | null; phone?: string | null;
      title?: string | null; company?: string | null; companyId?: string | null;
      companyRole?: 'staff' | 'customer'; location?: string | null;
      lifecycleStage?: string; ownerId?: string | null; leadSource?: string | null;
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
    const attrPatch: Record<string, unknown> = {};
    if (title !== undefined) attrPatch.title = title;
    if (location !== undefined) attrPatch.location = location;
    if (socialLinks !== undefined) attrPatch.social = socialLinks;
    let companyIdToSet: string | null | undefined = companyId;
    if (company !== undefined) {
      const trimmed = String(company ?? '').trim();
      if (!trimmed) {
        companyIdToSet = null;
        attrPatch.company = null;
      } else if (companyId === undefined) {
        const record = await resolveCompanyByName(pg, auth.accountId, auth.workspaceId ?? null, trimmed);
        companyIdToSet = record?.id ?? null;
        attrPatch.company = record?.name ?? trimmed.slice(0, 255);
      } else {
        attrPatch.company = trimmed.slice(0, 255);
      }
    } else if (companyId !== undefined) {
      if (companyId === null) {
        attrPatch.company = null;
      } else {
        const co = await pg.query<{ name: string }>(
          `SELECT name FROM companies WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
          [companyId, auth.accountId, auth.workspaceId ?? null],
        ).catch(() => ({ rows: [] as Array<{ name: string }> }));
        if (co.rows[0]) attrPatch.company = co.rows[0].name;
      }
    }
    if (companyIdToSet !== undefined) {
      sets.push(`company_id = $${i++}`);
      values.push(companyIdToSet);
    }
    if (companyRole !== undefined) {
      sets.push(`company_role = $${i++}`);
      values.push(companyRole);
    }
    if (lifecycleStage !== undefined) {
      sets.push(`lifecycle_stage = $${i++}`);
      values.push(lifecycleStage);
    }
    if (ownerId !== undefined) {
      sets.push(`owner_id = $${i++}::uuid`);
      values.push(ownerId);
    }
    if (leadSource !== undefined) {
      sets.push(`lead_source = $${i++}`);
      values.push(leadSource?.trim() || null);
    }
    if (Object.keys(attrPatch).length > 0) {
      // Merge into additional_attributes (jsonb || keeps unrelated keys).
      sets.push(`additional_attributes = COALESCE(additional_attributes, '{}'::jsonb) || $${i++}::jsonb`);
      values.push(JSON.stringify(attrPatch));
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

// GET /api/contacts/:id/timeline — unified customer activity timeline
// (conversations, notes, tasks and connected-app order/payment records).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/:id/timeline', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const own = await pg.query<{ id: string }>(
      'SELECT id FROM contacts WHERE id = $1::uuid AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2) LIMIT 1',
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    if (!own.rows[0]) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    const limit = Math.max(1, Math.min(100, parseInt(String(req.query.limit ?? '50'), 10) || 50));
    const [notes, tasks, convos, appEvents, calls] = await Promise.all([
      pg.query<{ id: string; body: string; author_id: string | null; created_at: string }>(
        'SELECT id, body, author_id, created_at FROM contact_notes WHERE contact_id = $1::uuid ORDER BY created_at DESC LIMIT 50',
        [req.params.id],
      ).catch(() => ({ rows: [] as Array<{ id: string; body: string; author_id: string | null; created_at: string }> })),
      pg.query<{ id: string; title: string; notes: string | null; due_at: string | null; status: string; priority: string; assigned_to: string | null; assigned_to_name: string | null; created_at: string; completed_at: string | null }>(
        `SELECT t.id, t.title, t.notes, t.due_at, t.status, t.priority, t.assigned_to,
                u.display_name AS assigned_to_name, t.created_at, t.completed_at
         FROM crm_tasks t LEFT JOIN users u ON u.id = t.assigned_to
         WHERE t.contact_id = $1::uuid AND t.account_id = $2
         ORDER BY t.created_at DESC LIMIT 50`,
        [req.params.id, auth.accountId],
      ).catch(() => ({ rows: [] as Array<{ id: string; title: string; notes: string | null; due_at: string | null; status: string; priority: string; assigned_to: string | null; assigned_to_name: string | null; created_at: string; completed_at: string | null }> })),
      pg.query<{ id: string; subject: string | null; channel_name: string | null; channel_platform: string | null; last_message_at: string | null; created_at: string; status: string }>(
        `SELECT c.id, c.subject, ch.name AS channel_name, ch.platform AS channel_platform,
                c.last_message_at, c.created_at, c.status
         FROM conversations c LEFT JOIN channels ch ON ch.id = c.channel_id
         WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid AND EXISTS (
           SELECT 1 FROM contact_identities ci WHERE ci.contact_id = $3::uuid AND ci.channel_id = c.channel_id
         )
         ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC LIMIT 30`,
        [auth.accountId, auth.workspaceId ?? null, req.params.id],
      ).catch(() => ({ rows: [] as Array<{ id: string; subject: string | null; channel_name: string | null; channel_platform: string | null; last_message_at: string | null; created_at: string; status: string }> })),
      pg.query<{ id: string; provider: string; event_type: string | null; payload: string | null; created_at: string }>(
        `SELECT id, provider, event_type, payload, created_at FROM integration_events
         WHERE account_id = $1 AND contact_id = $2::uuid ORDER BY created_at DESC LIMIT 30`,
        [auth.accountId, req.params.id],
      ).catch(() => ({ rows: [] as Array<{ id: string; provider: string; event_type: string | null; payload: string | null; created_at: string }> })),
      pg.query<{ id: string; direction: string; status: string; from_number: string | null; to_number: string | null; started_at: string; duration_seconds: number; recording_available: boolean }>(
        `SELECT id, direction, status, from_number, to_number, started_at, duration_seconds, recording_available
         FROM calls WHERE contact_id = $1::uuid AND account_id = $2 ORDER BY started_at DESC LIMIT 30`,
        [req.params.id, auth.accountId],
      ).catch(() => ({ rows: [] as Array<{ id: string; direction: string; status: string; from_number: string | null; to_number: string | null; started_at: string; duration_seconds: number; recording_available: boolean }> })),
    ]);
    const events: Array<{
      id: string; type: 'conversation' | 'note' | 'task' | 'app' | 'call'; title: string;
      description: string; at: string; meta: Record<string, unknown>;
    }> = [];
    for (const n of notes.rows) {
      events.push({
        id: `note:${n.id}`, type: 'note', title: 'Internal note',
        description: String(n.body ?? '').slice(0, 1000), at: n.created_at,
        meta: { noteId: n.id },
      });
    }
    for (const tsk of tasks.rows) {
      const done = tsk.status === 'done';
      const bits = [done ? 'Completed' : 'Open', tsk.priority !== 'normal' ? tsk.priority : '', tsk.assigned_to_name ?? '', tsk.due_at ? `Due ${new Date(tsk.due_at).toLocaleString()}` : ''].filter(Boolean);
      events.push({
        id: `task:${tsk.id}`, type: 'task', title: tsk.title,
        description: [tsk.notes, bits.join(' · ')].filter(Boolean).join(' — '),
        at: (done ? tsk.completed_at : null) ?? tsk.created_at,
        meta: { taskId: tsk.id, status: tsk.status, priority: tsk.priority, dueAt: tsk.due_at, assignedToName: tsk.assigned_to_name },
      });
    }
    for (const c of convos.rows) {
      events.push({
        id: `conversation:${c.id}`, type: 'conversation', title: c.subject || 'Conversation',
        description: `${c.channel_name || c.channel_platform || 'Chat'} · ${c.status}`,
        at: c.last_message_at || c.created_at,
        meta: { conversationId: c.id, status: c.status, platform: c.channel_platform, channelName: c.channel_name },
      });
    }
    for (const ev of appEvents.rows) {
      const rec = describeIntegrationEvent(ev.provider, ev.event_type, ev.payload);
      const bits = [rec.provider, rec.status, rec.detail].filter(Boolean);
      events.push({
        id: `app:${ev.id}`, type: 'app', title: rec.title,
        description: bits.join(' · '), at: ev.created_at,
        meta: { provider: ev.provider, kind: rec.kind, status: rec.status, reference: rec.reference, amount: rec.amount, currency: rec.currency },
      });
    }
    for (const c of calls.rows) {
      const peer = c.direction === 'inbound' ? c.from_number : c.to_number;
      const bits = [
        c.direction === 'inbound' ? 'Inbound call' : 'Outbound call',
        c.status,
        c.duration_seconds ? `${c.duration_seconds}s` : null,
        c.recording_available ? 'recording available' : null,
      ].filter(Boolean);
      events.push({
        id: `call:${c.id}`, type: 'call',
        title: `Call ${c.direction === 'inbound' ? 'from' : 'to'} ${peer || 'unknown number'}`,
        description: bits.join(' · '), at: c.started_at,
        meta: { callId: c.id, status: c.status, direction: c.direction, recordingAvailable: c.recording_available },
      });
    }
    events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    res.json({ events: events.slice(0, limit), total: events.length });
  } catch (err) {
    logger.error({ err }, 'Failed to load contact timeline');
    res.status(500).json({ error: 'Failed to load contact timeline' });
  }
});

// GET /api/contacts/:id/notes + POST — contact timeline notes.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
contactsRouter.get('/:id/notes', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const own = await pg.query('SELECT 1 FROM contacts WHERE id = $1::uuid AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2::uuid)', [req.params.id, auth.accountId, auth.workspaceId ?? null]);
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
    const own = await pg.query('SELECT 1 FROM contacts WHERE id = $1::uuid AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2::uuid)', [req.params.id, auth.accountId, auth.workspaceId ?? null]);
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
