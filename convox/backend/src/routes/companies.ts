import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { validate } from '../validation';

export const companiesRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
companiesRouter.use(authMiddleware(true));

const companyInputSchema = z.object({
  name: z.string().min(1).max(255),
  domain: z.string().max(255).nullable().optional(),
  website: z.string().max(500).nullable().optional(),
  email: z.string().email().max(320).nullable().optional(),
  phone: z.string().max(60).nullable().optional(),
  industry: z.string().max(120).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
});

const linkContactSchema = z.object({
  contactId: z.string().min(1),
  role: z.enum(['staff', 'customer']).optional(),
});

// GET /api/companies?search= — CRM companies with linked people counts.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
companiesRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  try {
    const { rows } = await pg.query(
      `SELECT co.id, co.name, co.domain, co.website, co.email, co.phone, co.industry,
              co.address, co.notes, co.created_at, co.updated_at,
              COUNT(ct.id)::int AS contacts,
              COUNT(ct.id) FILTER (WHERE ct.company_role = 'staff')::int AS staff_count,
              COUNT(ct.id) FILTER (WHERE COALESCE(ct.company_role, 'customer') <> 'staff')::int AS customer_count
       FROM companies co
       LEFT JOIN contacts ct ON ct.company_id = co.id
       WHERE co.account_id = $1 AND co.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND ($3::text = '' OR co.name ILIKE '%' || $3 || '%' OR COALESCE(co.domain, '') ILIKE '%' || $3 || '%'
              OR COALESCE(co.email, '') ILIKE '%' || $3 || '%')
       GROUP BY co.id
       ORDER BY co.name ASC
       LIMIT 300`,
      [auth.accountId, auth.workspaceId ?? null, search],
    );
    res.json({ companies: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to list companies');
    res.status(500).json({ error: 'Failed to list companies' });
  }
});

// POST /api/companies — create a company record.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
companiesRouter.post('/', validate(companyInputSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  const input = req.body as z.infer<typeof companyInputSchema>;
  try {
    const existing = await pg.query<{ id: string }>(
      `SELECT id FROM companies
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND lower(name) = lower($3)
       LIMIT 1`,
      [auth.accountId, auth.workspaceId ?? null, input.name.trim()],
    );
    if (existing.rows[0]) {
      res.status(409).json({ error: 'A company with that name already exists in this workspace.', companyId: existing.rows[0].id });
      return;
    }
    const { rows } = await pg.query(
      `INSERT INTO companies (account_id, workspace_id, name, domain, website, email, phone, industry, address, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        auth.accountId,
        auth.workspaceId ?? null,
        input.name.trim().slice(0, 255),
        input.domain?.trim() || null,
        input.website?.trim() || null,
        input.email?.trim().toLowerCase() || null,
        input.phone?.trim() || null,
        input.industry?.trim() || null,
        input.address?.trim() || null,
        input.notes?.trim() || null,
      ],
    );
    res.status(201).json({ company: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to create company');
    res.status(500).json({ error: 'Failed to create company' });
  }
});

// GET /api/companies/:id — company record + linked staff/customer contacts.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
companiesRouter.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  try {
    const own = await pg.query(
      `SELECT * FROM companies
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
       LIMIT 1`,
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    const company = own.rows[0];
    if (!company) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }
    const contacts = await pg.query(
      `SELECT ct.id, ct.name, ct.email, ct.phone, ct.avatar_url,
              ct.company_role, ct.additional_attributes->>'title' AS title,
              ct.additional_attributes->>'location' AS location,
              (SELECT COUNT(*)::int FROM conversations c
               WHERE c.account_id = $2 AND EXISTS (
                 SELECT 1 FROM contact_identities ci
                 WHERE ci.contact_id = ct.id AND ci.channel_id = c.channel_id
               )) AS conversations
       FROM contacts ct
       WHERE ct.company_id = $1::uuid AND ct.account_id = $2
       ORDER BY CASE WHEN ct.company_role = 'staff' THEN 0 ELSE 1 END, ct.name ASC`,
      [company.id, auth.accountId],
    );
    const rows = contacts.rows as Array<{ company_role?: string | null }>;
    const staffCount = rows.filter((ct) => ct.company_role === 'staff').length;
    res.json({
      company: { ...(company as Record<string, unknown>), contacts: rows.length, staff_count: staffCount, customer_count: rows.length - staffCount },
      contacts: rows,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load company');
    res.status(500).json({ error: 'Failed to load company' });
  }
});

// PATCH /api/companies/:id — update company details.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
companiesRouter.patch('/:id', validate(companyInputSchema.partial()), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  const input = req.body as Partial<z.infer<typeof companyInputSchema>>;
  try {
    const own = await pg.query<{ id: string }>(
      `SELECT id FROM companies
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
       LIMIT 1`,
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    if (!own.rows[0]) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [req.params.id, auth.accountId, auth.workspaceId ?? null];
    let i = 4;
    const fields: Array<keyof typeof input> = ['name', 'domain', 'website', 'email', 'phone', 'industry', 'address', 'notes'];
    for (const field of fields) {
      if (input[field] === undefined) continue;
      let value: string | null = input[field] === null ? null : String(input[field]).trim();
      if (field === 'name') {
        if (!value) { res.status(422).json({ error: 'Company name is required' }); return; }
        value = value.slice(0, 255);
      } else if (field === 'email' && value) {
        value = value.toLowerCase();
      }
      sets.push(`${field} = $${i++}`);
      values.push(value || null);
    }
    const { rows } = await pg.query(
      `UPDATE companies SET ${sets.join(', ')}
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
       RETURNING *`,
      values,
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }
    if (input.name !== undefined) {
      await pg.query(
        `UPDATE contacts
         SET additional_attributes = COALESCE(additional_attributes, '{}'::jsonb) || jsonb_build_object('company', $2::text),
             updated_at = NOW()
         WHERE company_id = $1::uuid`,
        [req.params.id, rows[0].name],
      ).catch(() => undefined);
    }
    res.json({ company: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update company');
    res.status(500).json({ error: 'Failed to update company' });
  }
});

// DELETE /api/companies/:id — remove company, unlink contacts.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
companiesRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  try {
    const own = await pg.query<{ id: string }>(
      `SELECT id FROM companies
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
       LIMIT 1`,
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    if (!own.rows[0]) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }
    await pg.query(
      `UPDATE contacts
       SET company_id = NULL, company_role = 'customer',
           additional_attributes = COALESCE(additional_attributes, '{}'::jsonb) - 'company',
           updated_at = NOW()
       WHERE company_id = $1::uuid`,
      [req.params.id],
    );
    await pg.query('DELETE FROM companies WHERE id = $1::uuid', [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete company');
    res.status(500).json({ error: 'Failed to delete company' });
  }
});

// POST /api/companies/:id/contacts — link (or move) a contact as staff/customer.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
companiesRouter.post('/:id/contacts', validate(linkContactSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  const { contactId, role } = req.body as z.infer<typeof linkContactSchema>;
  try {
    const company = await pg.query<{ id: string; name: string }>(
      `SELECT id, name FROM companies
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid
       LIMIT 1`,
      [req.params.id, auth.accountId, auth.workspaceId ?? null],
    );
    if (!company.rows[0]) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }
    const { rows } = await pg.query(
      `UPDATE contacts
       SET company_id = $1::uuid, company_role = $2,
           additional_attributes = COALESCE(additional_attributes, '{}'::jsonb) || jsonb_build_object('company', $3::text),
           updated_at = NOW()
       WHERE id = $4::uuid AND account_id = $5 AND workspace_id IS NOT DISTINCT FROM $6::uuid
       RETURNING *`,
      [req.params.id, role ?? 'customer', company.rows[0].name, contactId, auth.accountId, auth.workspaceId ?? null],
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    res.json({ contact: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to link contact to company');
    res.status(500).json({ error: 'Failed to link contact' });
  }
});

// DELETE /api/companies/:id/contacts/:contactId — unlink a contact.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
companiesRouter.delete('/:id/contacts/:contactId', async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query(
      `UPDATE contacts
       SET company_id = NULL, company_role = 'customer',
           additional_attributes = COALESCE(additional_attributes, '{}'::jsonb) - 'company',
           updated_at = NOW()
       WHERE id = $1::uuid AND company_id = $2::uuid AND account_id = $3
       RETURNING id`,
      [req.params.contactId, req.params.id, auth.accountId],
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Linked contact not found' });
      return;
    }
    res.json({ unlinked: true });
  } catch (err) {
    logger.error({ err }, 'Failed to unlink contact from company');
    res.status(500).json({ error: 'Failed to unlink contact' });
  }
});
