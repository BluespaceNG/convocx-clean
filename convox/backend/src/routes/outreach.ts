/**
 * Growth / outreach agent routes (Phase 1).
 *
 * Everything is workspace-scoped via auth + account_id/workspace_id. AI is
 * metered via the existing AI credits + ledger when an OpenAI key is
 * available; otherwise processOutreachLead falls back to transparent
 * heuristic qualification/drafts (mode=rules/fallback in the ledger).
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import type { AuthenticatedRequest } from '../middleware/types';
import type { Db } from '../services/conversations';
import { validate } from '../validation';
import { logger } from '../config/logger';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import { consumeAiCredit } from '../services/aiCredits';
import { resolveOpenAiKey } from '../services/aiProvider';
import { getWorkspaceSetting } from './workspaceSettings';
import {
  OutreachError,
  normalizeDomainValue,
  processOutreachLead,
  sendOutreachDraft,
  websiteUrlFromInput,
} from '../services/outreachAgent';

export const outreachRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.use(authMiddleware(true));

function pgOf(req: AuthenticatedRequest): Db {
  return req.db ?? (req.app.locals.pg as Pool);
}
function poolOf(req: AuthenticatedRequest): Pool {
  return req.app.locals.pg as Pool;
}
function scopeParams(req: AuthenticatedRequest): [string, string | null] {
  return [req.auth!.accountId, req.auth!.workspaceId ?? null];
}

async function senderNameOf(pg: Db, req: AuthenticatedRequest): Promise<string> {
  try {
    const r = await pg.query<{ display_name: string | null; email: string | null }>(
      'SELECT display_name, email FROM users WHERE id = $1 LIMIT 1',
      [req.auth!.userId],
    );
    const name = (r.rows[0]?.display_name || '').trim();
    return name || (r.rows[0]?.email ?? req.auth!.userEmail ?? 'The team');
  } catch {
    return req.auth!.userEmail ?? 'The team';
  }
}

async function aiContextForLead(
  req: AuthenticatedRequest,
  pg: Db,
  apiKey: string,
  limits: Awaited<ReturnType<typeof getPlanLimits>>,
): Promise<{ apiKey: string | null; aiAllowed: boolean }> {
  if (!apiKey || !hasPlanFeature(limits, 'ai_assist')) return { apiKey: null, aiAllowed: false };
  try {
    const verdict = await consumeAiCredit(poolOf(req), req.auth!.workspaceId, limits.aiCredits);
    return verdict === 'ok' ? { apiKey, aiAllowed: true } : { apiKey: null, aiAllowed: false };
  } catch {
    return { apiKey: null, aiAllowed: false };
  }
}

async function loadMailboxes(req: AuthenticatedRequest) {
  const pg = pgOf(req);
  const { rows } = await pg.query<{ id: string; name: string; connection_status: string | null; is_active: boolean; status?: string }>(
    `SELECT id, name, connection_status, is_active
     FROM channels
     WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND platform = 'email' AND is_active = true
     ORDER BY created_at ASC`,
    scopeParams(req),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    connected: (r.connection_status ?? 'connected') !== 'unauthorized',
  }));
}

// ── GET /api/outreach/overview ─────────────────────────────────────────
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/overview', async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const [
      statsRes, draftStatsRes, campaignsRes, activitiesRes, repliesRes, reviewRes, mailboxes,
    ] = await Promise.all([
      pg.query<Record<string, number>>(
        `SELECT
           COUNT(*)::int AS total_leads,
           COUNT(*) FILTER (WHERE status = 'qualified')::int AS needs_review,
           COUNT(*) FILTER (WHERE status IN ('qualified','approved','contacted','replied'))::int AS qualified,
           COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
           COUNT(*) FILTER (WHERE status IN ('contacted','replied'))::int AS contacted,
           COUNT(*) FILTER (WHERE status = 'replied')::int AS replies,
           COUNT(*) FILTER (WHERE is_hot = true)::int AS hot,
           COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
           COUNT(*) FILTER (WHERE status = 'unsubscribed')::int AS unsubscribed,
           COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE)::int AS found_today,
           COUNT(*) FILTER (WHERE status = 'new')::int AS pending_research
         FROM outreach_leads
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid`,
        [accountId, workspaceId],
      ),
      pg.query<Record<string, number>>(
        `SELECT
           COUNT(*) FILTER (WHERE d.status = 'sent')::int AS sent_total,
           COUNT(*) FILTER (WHERE d.status = 'sent' AND d.sent_at >= CURRENT_DATE)::int AS sent_today,
           COUNT(*) FILTER (WHERE d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '7 days')::int AS sent_7d,
           COUNT(*) FILTER (WHERE d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '30 days')::int AS sent_30d
         FROM outreach_drafts d JOIN outreach_leads l ON l.id = d.lead_id
         WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid`,
        [accountId, workspaceId],
      ),
      pg.query<Record<string, unknown>>(
        `SELECT c.*, ch.name AS channel_name,
           (SELECT COUNT(*)::int FROM outreach_leads l WHERE l.campaign_id = c.id) AS lead_count,
           (SELECT COUNT(*)::int FROM outreach_leads l WHERE l.campaign_id = c.id AND l.status = 'new') AS pending_count,
           (SELECT COUNT(*)::int FROM outreach_leads l WHERE l.campaign_id = c.id AND l.status = 'qualified') AS qualified_count,
           (SELECT COUNT(*)::int FROM outreach_leads l WHERE l.campaign_id = c.id AND l.status IN ('approved','contacted','replied')) AS approved_count,
           (SELECT COUNT(*)::int FROM outreach_leads l WHERE l.campaign_id = c.id AND l.status = 'contacted') AS contacted_count,
           (SELECT COUNT(*)::int FROM outreach_leads l WHERE l.campaign_id = c.id AND l.status = 'replied') AS replied_count,
           (SELECT COUNT(*)::int FROM outreach_leads l WHERE l.campaign_id = c.id AND l.is_hot = true) AS hot_count,
           (SELECT COUNT(*)::int FROM outreach_drafts d JOIN outreach_leads l ON l.id = d.lead_id WHERE l.campaign_id = c.id AND d.status = 'sent') AS sent_count
         FROM outreach_campaigns c LEFT JOIN channels ch ON ch.id = c.channel_id
         WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid
         ORDER BY c.created_at DESC LIMIT 50`,
        [accountId, workspaceId],
      ),
      pg.query<Record<string, unknown>>(
        `SELECT a.id, a.type, a.detail, a.metadata, a.lead_id, a.campaign_id, a.created_at,
                l.company_name, l.contact_name, u.display_name AS actor_name
         FROM outreach_activities a
         LEFT JOIN outreach_leads l ON l.id = a.lead_id
         LEFT JOIN users u ON u.id = a.actor_user_id
         WHERE a.account_id = $1 AND a.workspace_id IS NOT DISTINCT FROM $2::uuid
         ORDER BY a.created_at DESC LIMIT 20`,
        [accountId, workspaceId],
      ),
      pg.query<Record<string, unknown>>(
        `SELECT id, company_name, contact_name, contact_email, is_hot, last_reply_at, conversation_id, status
         FROM outreach_leads
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND status = 'replied'
         ORDER BY is_hot DESC, last_reply_at DESC NULLS LAST LIMIT 5`,
        [accountId, workspaceId],
      ),
      pg.query<Record<string, unknown>>(
        `SELECT l.id, l.company_name, l.domain, l.contact_name, l.contact_title, l.contact_email,
                l.score, l.fit_reasons, l.status, c.name AS campaign_name
         FROM outreach_leads l JOIN outreach_campaigns c ON c.id = l.campaign_id
         WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid AND l.status = 'qualified'
         ORDER BY l.score DESC NULLS LAST, l.last_activity_at DESC LIMIT 5`,
        [accountId, workspaceId],
      ),
      loadMailboxes(req),
    ]);

    let apiKey = '';
    try { apiKey = await resolveOpenAiKey(poolOf(req), accountId); } catch { apiKey = ''; }
    res.json({
      metrics: { ...statsRes.rows[0], ...draftStatsRes.rows[0] },
      campaigns: campaignsRes.rows,
      recent_activity: activitiesRes.rows,
      recent_replies: repliesRes.rows,
      review_leads: reviewRes.rows,
      mailboxes,
      ai_configured: Boolean(apiKey),
      generated_at: new Date().toISOString(),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load outreach overview');
    res.status(500).json({ error: 'Failed to load Growth overview' });
  }
});

// ── Leads list + detail ────────────────────────────────────────────────
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/leads', async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const statusRaw = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const campaignId = typeof req.query.campaign_id === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.campaign_id) ? req.query.campaign_id : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const status = statusRaw === 'needs_review' ? 'qualified' : statusRaw;
  try {
    const { rows } = await pg.query<Record<string, unknown>>(
      `SELECT l.*, c.name AS campaign_name, c.channel_id AS campaign_channel_id,
         (SELECT COUNT(*)::int FROM outreach_drafts d WHERE d.lead_id = l.id) AS draft_count,
         (SELECT COUNT(*)::int FROM outreach_drafts d WHERE d.lead_id = l.id AND d.status = 'sent') AS sent_count,
         (SELECT MIN(d.step) FROM outreach_drafts d WHERE d.lead_id = l.id AND d.status = 'approved') AS next_send_step,
         (SELECT COUNT(*)::int FROM outreach_drafts d WHERE d.lead_id = l.id AND d.status = 'approved') AS approved_drafts
       FROM outreach_leads l JOIN outreach_campaigns c ON c.id = l.campaign_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND ($3::text = '' OR l.status = $3)
         AND ($4::uuid IS NULL OR l.campaign_id = $4::uuid)
         AND ($5::text = '' OR lower(l.company_name) LIKE $5 OR lower(COALESCE(l.domain,'')) LIKE $5 OR lower(COALESCE(l.contact_name,'')) LIKE $5 OR lower(COALESCE(l.contact_email,'')) LIKE $5)
       ORDER BY l.last_activity_at DESC, l.created_at DESC
       LIMIT 250`,
      [accountId, workspaceId, status, campaignId, search ? `%${search}%` : ''],
    );
    res.json({ leads: rows, total: rows.length });
  } catch (err) {
    logger.error({ err }, 'Failed to list outreach leads');
    res.status(500).json({ error: 'Failed to load leads' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/leads/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const leadRes = await pg.query<Record<string, unknown>>(
      `SELECT l.*, c.name AS campaign_name, c.channel_id AS campaign_channel_id
       FROM outreach_leads l JOIN outreach_campaigns c ON c.id = l.campaign_id
       WHERE l.id = $1 AND l.account_id = $2 AND l.workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    const lead = leadRes.rows[0];
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    const [drafts, activities] = await Promise.all([
      pg.query<Record<string, unknown>>(
        'SELECT * FROM outreach_drafts WHERE lead_id = $1 ORDER BY step ASC',
        [req.params.id],
      ),
      pg.query<Record<string, unknown>>(
        `SELECT id, type, detail, metadata, created_at, actor_user_id
         FROM outreach_activities WHERE lead_id = $1 AND account_id = $2 ORDER BY created_at DESC LIMIT 20`,
        [req.params.id, accountId],
      ),
    ]);
    res.json({ lead, drafts: drafts.rows, activities: activities.rows });
  } catch (err) {
    logger.error({ err }, 'Failed to load outreach lead');
    res.status(500).json({ error: 'Failed to load lead' });
  }
});

// ── Import / campaigns ─────────────────────────────────────────────────
const importRowSchema = z.object({
  company: z.string().max(255).optional(),
  companyName: z.string().max(255).optional(),
  domain: z.string().max(255).optional(),
  website: z.string().max(500).optional(),
  websiteUrl: z.string().max(500).optional(),
  name: z.string().max(255).optional(),
  contactName: z.string().max(255).optional(),
  email: z.string().max(320).optional(),
  contactEmail: z.string().max(320).optional(),
  title: z.string().max(255).optional(),
  contactTitle: z.string().max(255).optional(),
  location: z.string().max(255).optional(),
  industry: z.string().max(120).optional(),
}).passthrough();

const importSchema = z.object({
  campaignName: z.string().max(160).optional(),
  channelId: z.string().uuid().nullable().optional(),
  rows: z.array(importRowSchema).min(1).max(500),
});

function titleCaseDomain(domain: string): string {
  const base = domain.replace(/^www\./, '').split('.')[0] || domain;
  return base.split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/import', validate(importSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const { rows, channelId = null } = req.body as z.infer<typeof importSchema>;
  const campaignName = (req.body as { campaignName?: string }).campaignName?.trim()
    || `Outreach ${new Date().toISOString().slice(0, 10)}`;
  try {
    if (channelId) {
      const ch = await pg.query<{ id: string }>(
        `SELECT id FROM channels WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid AND platform = 'email' LIMIT 1`,
        [channelId, accountId, workspaceId],
      );
      if (ch.rows.length === 0) {
        res.status(422).json({ error: 'Choose a connected email mailbox for this campaign' });
        return;
      }
    }
    const normalized: Array<{
      company_name: string; domain: string | null; website_url: string | null;
      contact_name: string | null; contact_title: string | null; contact_email: string | null;
      location: string | null; industry: string | null; source_ref: string;
    }> = [];
    const seenEmails = new Set<string>();
    const seenDomains = new Set<string>();
    let skipped = 0;
    for (const raw of rows) {
      const rawSite = raw.websiteUrl || raw.website || raw.domain || '';
      const rawEmail = (raw.contactEmail || raw.email || '').trim().toLowerCase();
      const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail) ? rawEmail : null;
      const domain = normalizeDomainValue(rawSite) || (emailValid ? normalizeDomainValue(emailValid.split('@')[1] ?? '') : null);
      const websiteUrl = rawSite ? (websiteUrlFromInput(rawSite) ?? (domain ? websiteUrlFromInput(domain) : null)) : (domain ? websiteUrlFromInput(domain) : null);
      const company = (raw.companyName || raw.company || '').trim()
        || (domain ? titleCaseDomain(domain) : '');
      if (!company && !domain && !emailValid) continue;
      const contactEmail = emailValid;
      // Two contacts at the same company domain are allowed when they have
      // distinct emails; domain alone only dedupes a contact with no email.
      if ((contactEmail && seenEmails.has(contactEmail)) || (!contactEmail && domain && seenDomains.has(domain))) { skipped += 1; continue; }
      if (contactEmail) seenEmails.add(contactEmail);
      if (domain) seenDomains.add(domain);
      normalized.push({
        company_name: (company || domain || contactEmail || 'Prospect').slice(0, 255),
        domain,
        website_url: websiteUrl,
        contact_name: (raw.contactName || raw.name || '').trim().slice(0, 255) || null,
        contact_title: (raw.contactTitle || raw.title || '').trim().slice(0, 255) || null,
        contact_email: contactEmail,
        location: (raw.location || '').trim().slice(0, 255) || null,
        industry: (raw.industry || '').trim().slice(0, 120) || null,
        source_ref: campaignName.slice(0, 500),
      });
    }
    if (normalized.length === 0) {
      res.status(422).json({ error: 'No usable leads found — include a company/domain, website or email.' });
      return;
    }
    const emails = normalized.map((r) => r.contact_email).filter((v): v is string => Boolean(v));
    const domains = normalized.map((r) => r.domain).filter((v): v is string => Boolean(v));
    const existingRes = await pg.query<{ email: string | null; domain: string | null }>(
      `SELECT lower(contact_email) AS email, lower(domain) AS domain FROM outreach_leads
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND ((lower(contact_email) = ANY($3::text[])) OR (lower(domain) = ANY($4::text[])))`,
      [accountId, workspaceId, emails, domains],
    );
    const existingEmails = new Set(existingRes.rows.map((r) => r.email).filter(Boolean));
    const existingDomains = new Set(existingRes.rows.map((r) => r.domain).filter(Boolean));
    const fresh = normalized.filter((r) => {
      if (r.contact_email) return !existingEmails.has(r.contact_email);
      return !(r.domain && existingDomains.has(r.domain));
    });
    skipped += normalized.length - fresh.length;
    if (fresh.length === 0) {
      res.status(409).json({ error: 'All of these leads already exist in Growth.', code: 'OUTREACH_DUPLICATES', skipped });
      return;
    }
    const campRes = await pg.query<Record<string, unknown>>(
      `INSERT INTO outreach_campaigns (account_id, workspace_id, name, status, channel_id, created_by)
       VALUES ($1, $2, $3, 'active', $4, $5) RETURNING *`,
      [accountId, workspaceId, campaignName.slice(0, 160), channelId, req.auth!.userId],
    );
    const campaign = campRes.rows[0] as { id: string; name: string };
    const leads: Array<Record<string, unknown>> = [];
    for (const row of fresh) {
      const ins = await pg.query<Record<string, unknown>>(
        `INSERT INTO outreach_leads (
           campaign_id, account_id, workspace_id, company_name, domain, website_url,
           contact_name, contact_title, contact_email, location, industry, source, source_ref, status, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'import', $12, 'new', $13)
         RETURNING *`,
        [
          campaign.id, accountId, workspaceId, row.company_name, row.domain, row.website_url,
          row.contact_name, row.contact_title, row.contact_email, row.location, row.industry,
          row.source_ref, req.auth!.userId,
        ],
      );
      if (ins.rows[0]) leads.push(ins.rows[0]);
    }
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, 'campaign.imported', $5, $6::jsonb)`,
      [
        accountId, workspaceId, campaign.id, req.auth!.userId,
        `Imported ${leads.length} lead${leads.length === 1 ? '' : 's'} into ${campaignName}${skipped ? ` (${skipped} duplicate${skipped === 1 ? '' : 's'} skipped)` : ''}`,
        JSON.stringify({ imported: leads.length, skipped }),
      ],
    ).catch(() => undefined);
    res.status(201).json({ campaign: { ...campaign, lead_count: leads.length, pending_count: leads.length }, imported: leads.length, skipped, leads });
  } catch (err) {
    logger.error({ err }, 'Failed to import outreach leads');
    res.status(500).json({ error: 'Failed to import leads' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/campaigns/:id/run', async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const campRes = await pg.query<{ id: string; name: string }>(
      `SELECT id, name FROM outreach_campaigns WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    const campaign = campRes.rows[0];
    if (!campaign) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    const pending = await pg.query<{ id: string }>(
      `SELECT id FROM outreach_leads
       WHERE campaign_id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid AND status = 'new'
       ORDER BY created_at ASC LIMIT 25`,
      [campaign.id, accountId, workspaceId],
    );
    const ids = pending.rows.map((r) => r.id);
    if (ids.length === 0) {
      res.json({ processed: 0, qualified: 0, rejected: 0, failed: 0, remaining: 0, message: 'No new leads to research in this campaign.' });
      return;
    }
    const limits = await getPlanLimits(poolOf(req), req.auth!.plan.tier, accountId);
    let apiKey = '';
    try { apiKey = await resolveOpenAiKey(poolOf(req), accountId); } catch { apiKey = ''; }
    const brandVoice = await getWorkspaceSetting<Record<string, unknown> | null>(pg, workspaceId, 'brandvoice', null);
    const senderName = await senderNameOf(pg, req);
    let processed = 0; let qualified = 0; let rejected = 0; let failed = 0;
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < ids.length) {
        const leadId = ids[cursor++];
        try {
          const ai = await aiContextForLead(req, pg, apiKey, limits);
          const result = await processOutreachLead(pg, leadId, {
            accountId, workspaceId, userId: req.auth!.userId, campaignName: campaign.name,
            senderName, apiKey: ai.apiKey, aiAllowed: ai.aiAllowed, brandVoice,
          });
          if (result) {
            processed += 1;
            if (result.lead.status === 'qualified') qualified += 1;
            else if (result.lead.status === 'rejected') rejected += 1;
          }
        } catch (err) {
          failed += 1;
          logger.warn({ err, leadId, campaignId: campaign.id }, 'Outreach agent failed for lead');
          await pg.query(
            `UPDATE outreach_leads SET research_error = $2, updated_at = NOW() WHERE id = $1 AND account_id = $3`,
            [leadId, (err instanceof Error ? err.message : 'Research failed').slice(0, 500), accountId],
          ).catch(() => undefined);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, ids.length) }, () => worker()));
    const remainingRes = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM outreach_leads WHERE campaign_id = $1 AND account_id = $2 AND status = 'new'`,
      [campaign.id, accountId],
    );
    res.json({ processed, qualified, rejected, failed, remaining: remainingRes.rows[0]?.count ?? 0 });
  } catch (err) {
    logger.error({ err }, 'Failed to run outreach campaign');
    res.status(500).json({ error: 'Failed to run the agent' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/research', async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const limits = await getPlanLimits(poolOf(req), req.auth!.plan.tier, accountId);
    let apiKey = '';
    try { apiKey = await resolveOpenAiKey(poolOf(req), accountId); } catch { apiKey = ''; }
    const ai = await aiContextForLead(req, pg, apiKey, limits);
    const brandVoice = await getWorkspaceSetting<Record<string, unknown> | null>(pg, workspaceId, 'brandvoice', null);
    const senderName = await senderNameOf(pg, req);
    const result = await processOutreachLead(pg, req.params.id, {
      accountId, workspaceId, userId: req.auth!.userId, senderName, apiKey: ai.apiKey, aiAllowed: ai.aiAllowed, brandVoice,
    });
    if (!result) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    res.json({ lead: result.lead, drafts: result.drafts });
  } catch (err) {
    if (err instanceof OutreachError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, 'Failed to research outreach lead');
    res.status(500).json({ error: 'Failed to research lead' });
  }
});

// ── Lead updates / approval / status actions ───────────────────────────
const leadPatchSchema = z.object({
  companyName: z.string().min(1).max(255).optional(),
  contactName: z.string().max(255).nullable().optional(),
  contactTitle: z.string().max(255).nullable().optional(),
  contactEmail: z.string().max(320).nullable().optional(),
  location: z.string().max(255).nullable().optional(),
  industry: z.string().max(120).nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.patch('/leads/:id', validate(leadPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const body = req.body as z.infer<typeof leadPatchSchema>;
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  const push = (col: string, value: unknown, cast = '') => { sets.push(`${col} = $${i++}${cast}`); values.push(value); };
  if (body.companyName !== undefined) push('company_name', body.companyName.trim());
  if (body.contactName !== undefined) push('contact_name', body.contactName ? body.contactName.trim() : null);
  if (body.contactTitle !== undefined) push('contact_title', body.contactTitle ? body.contactTitle.trim() : null);
  if (body.contactEmail !== undefined) {
    const email = body.contactEmail?.trim().toLowerCase() || null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      res.status(422).json({ error: 'Enter a valid contact email' });
      return;
    }
    push('contact_email', email);
  }
  if (body.location !== undefined) push('location', body.location ? body.location.trim() : null);
  if (body.industry !== undefined) push('industry', body.industry ? body.industry.trim() : null);
  values.push(req.params.id, accountId, workspaceId);
  try {
    const { rows } = await pg.query<Record<string, unknown>>(
      `UPDATE outreach_leads SET ${sets.join(', ')}, updated_at = NOW(), last_activity_at = NOW()
       WHERE id = $${i} AND account_id = $${i + 1} AND workspace_id IS NOT DISTINCT FROM $${i + 2}::uuid
       RETURNING *`,
      values,
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    res.json({ lead: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update outreach lead');
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

async function approveLead(pg: Db, req: AuthenticatedRequest, leadId: string): Promise<{ lead: Record<string, unknown>; drafts: Record<string, unknown>[] }> {
  const [accountId, workspaceId] = scopeParams(req);
  const leadRes = await pg.query<Record<string, unknown> & { status: string; company_name: string; campaign_id: string }>(
    `SELECT * FROM outreach_leads WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [leadId, accountId, workspaceId],
  );
  const lead = leadRes.rows[0];
  if (!lead) throw new OutreachError(404, 'OUTREACH_LEAD_NOT_FOUND', 'Lead not found');
  if (lead.status !== 'qualified' && lead.status !== 'approved') {
    throw new OutreachError(409, 'OUTREACH_LEAD_NOT_REVIEWABLE', lead.status === 'rejected'
      ? 'This lead was rejected — re-run research or import/update it before approving.'
      : 'Only qualified leads waiting for review can be approved.');
  }
  const draftCount = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM outreach_drafts WHERE lead_id = $1', [lead.id]);
  if ((draftCount.rows[0]?.count ?? 0) === 0) {
    throw new OutreachError(409, 'OUTREACH_NO_DRAFTS', 'Run the agent on this lead before approving.');
  }
  const updated = await pg.query<Record<string, unknown>>(
    `UPDATE outreach_leads SET status = 'approved', approved_at = COALESCE(approved_at, NOW()), approved_by = COALESCE(approved_by, $2::uuid), updated_at = NOW(), last_activity_at = NOW()
     WHERE id = $1 RETURNING *`,
    [lead.id, req.auth!.userId],
  );
  const drafts = await pg.query<Record<string, unknown>>(
    `UPDATE outreach_drafts SET status = 'approved', approved_at = COALESCE(approved_at, NOW()), updated_at = NOW()
     WHERE lead_id = $1 AND status = 'draft' RETURNING *`,
    [lead.id],
  );
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, $5, 'lead.approved', $6, $7::jsonb)`,
    [
      req.auth!.accountId, req.auth!.workspaceId ?? null, lead.campaign_id, lead.id, req.auth!.userId,
      `Approved ${lead.company_name} — sequence drafts ready to send`,
      JSON.stringify({ drafts: drafts.rows.length }),
    ],
  ).catch(() => undefined);
  const allDrafts = await pg.query<Record<string, unknown>>('SELECT * FROM outreach_drafts WHERE lead_id = $1 ORDER BY step ASC', [lead.id]);
  return { lead: updated.rows[0] ?? lead, drafts: allDrafts.rows };
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/bulk-approve', validate(z.object({ leadIds: z.array(z.string().uuid()).min(1).max(100) })), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const { leadIds } = req.body as { leadIds: string[] };
  try {
    const leads = await pg.query<{ id: string; company_name: string; campaign_id: string }>(
      `SELECT id, company_name, campaign_id FROM outreach_leads
       WHERE id = ANY($3::uuid[]) AND account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND status = 'qualified'`,
      [accountId, workspaceId, leadIds],
    );
    if (leads.rows.length === 0) {
      res.json({ approved: 0 });
      return;
    }
    const ids = leads.rows.map((l) => l.id);
    await pg.query(
      `UPDATE outreach_leads SET status = 'approved', approved_at = COALESCE(approved_at, NOW()), approved_by = COALESCE(approved_by, $3::uuid), updated_at = NOW(), last_activity_at = NOW()
       WHERE id = ANY($1::uuid[]) AND account_id = $2`,
      [ids, accountId, req.auth!.userId],
    );
    await pg.query(
      `UPDATE outreach_drafts SET status = 'approved', approved_at = COALESCE(approved_at, NOW()), updated_at = NOW()
       WHERE lead_id = ANY($1::uuid[]) AND status = 'draft'`,
      [ids],
    );
    for (const l of leads.rows) {
      await pg.query(
        `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
         VALUES ($1, $2, $3, $4, $5, 'lead.approved', $6, '{}'::jsonb)`,
        [accountId, workspaceId, l.campaign_id, l.id, req.auth!.userId, `Approved ${l.company_name}`],
      ).catch(() => undefined);
    }
    res.json({ approved: leads.rows.length, leadIds: ids });
  } catch (err) {
    logger.error({ err }, 'Failed to bulk approve outreach leads');
    res.status(500).json({ error: 'Failed to approve leads' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/approve', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await approveLead(pgOf(req), req, req.params.id);
    res.json(result);
  } catch (err) {
    if (err instanceof OutreachError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, 'Failed to approve outreach lead');
    res.status(500).json({ error: 'Failed to approve lead' });
  }
});

async function closeLead(req: AuthenticatedRequest, status: 'rejected' | 'unsubscribed'): Promise<{ lead: Record<string, unknown> }> {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const leadRes = await pg.query<Record<string, unknown> & { company_name: string; campaign_id: string }>(
    `SELECT * FROM outreach_leads WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [req.params.id, accountId, workspaceId],
  );
  const lead = leadRes.rows[0];
  if (!lead) throw new OutreachError(404, 'OUTREACH_LEAD_NOT_FOUND', 'Lead not found');
  const updated = await pg.query<Record<string, unknown>>(
    `UPDATE outreach_leads SET status = $2, is_hot = CASE WHEN $2 = 'unsubscribed' THEN FALSE ELSE is_hot END, updated_at = NOW(), last_activity_at = NOW()
     WHERE id = $1 RETURNING *`,
    [lead.id, status],
  );
  await pg.query(
    `UPDATE outreach_drafts SET status = 'skipped', updated_at = NOW() WHERE lead_id = $1 AND status IN ('draft','approved')`,
    [lead.id],
  ).catch(() => undefined);
  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '{}'::jsonb)`,
    [
      accountId, workspaceId, lead.campaign_id, lead.id, req.auth!.userId,
      status === 'rejected' ? 'lead.rejected' : 'lead.unsubscribed',
      status === 'rejected' ? `Dismissed ${lead.company_name}` : `Unsubscribed ${lead.company_name} — no further emails`,
    ],
  ).catch(() => undefined);
  return { lead: updated.rows[0] ?? lead };
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/reject', async (req: AuthenticatedRequest, res: Response) => {
  try { res.json(await closeLead(req, 'rejected')); }
  catch (err) {
    if (err instanceof OutreachError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to reject outreach lead');
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/unsubscribe', async (req: AuthenticatedRequest, res: Response) => {
  try { res.json(await closeLead(req, 'unsubscribed')); }
  catch (err) {
    if (err instanceof OutreachError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to unsubscribe outreach lead');
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

// ── Draft edit + send ──────────────────────────────────────────────────
const draftPatchSchema = z.object({
  subject: z.string().min(1).max(250).optional(),
  body: z.string().min(1).max(12000).optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.patch('/drafts/:id', validate(draftPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const body = req.body as z.infer<typeof draftPatchSchema>;
  try {
    const draftRes = await pg.query<Record<string, unknown> & { status: string; lead_id: string; lead_status: string }>(
      `SELECT d.*, l.account_id, l.workspace_id, l.status AS lead_status
       FROM outreach_drafts d JOIN outreach_leads l ON l.id = d.lead_id
       WHERE d.id = $1 AND l.account_id = $2 AND l.workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    const draft = draftRes.rows[0];
    if (!draft) {
      res.status(404).json({ error: 'Draft not found' });
      return;
    }
    if (['sent', 'skipped'].includes(draft.status)) {
      res.status(409).json({ error: 'This draft is already sent/skipped and cannot be edited.' });
      return;
    }
    if (['replied', 'unsubscribed', 'rejected'].includes(draft.lead_status)) {
      res.status(409).json({ error: 'This lead is closed — drafts can no longer be edited.' });
      return;
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    let i = 1;
    if (body.subject !== undefined) { sets.push(`subject = $${i++}`); values.push(body.subject.trim()); }
    if (body.body !== undefined) { sets.push(`body = $${i++}`); values.push(body.body.trim()); }
    values.push(req.params.id);
    const updated = await pg.query<Record<string, unknown>>(
      `UPDATE outreach_drafts SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`,
      values,
    );
    await pg.query(
      `UPDATE outreach_leads SET last_activity_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [draft.lead_id],
    ).catch(() => undefined);
    res.json({ draft: updated.rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update outreach draft');
    res.status(500).json({ error: 'Failed to save draft' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/send', validate(z.object({ draftId: z.string().uuid().nullable().optional(), channelId: z.string().uuid().nullable().optional() })), async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  const { draftId = null, channelId = null } = req.body as { draftId?: string | null; channelId?: string | null };
  try {
    const result = await sendOutreachDraft(pgOf(req), {
      accountId, workspaceId, userId: req.auth!.userId, leadId: req.params.id,
      draftId, channelId,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof OutreachError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, 'Failed to send outreach email');
    res.status(500).json({ error: 'Failed to send email' });
  }
});
