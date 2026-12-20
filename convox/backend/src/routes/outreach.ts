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
import { moduleGate } from '../services/workspaceModules';
import type { AuthenticatedRequest } from '../middleware/types';
import type { Db } from '../services/conversations';
import { validate } from '../validation';
import { logger } from '../config/logger';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import { consumeAiCredit } from '../services/aiCredits';
import { resolveOpenAiKey } from '../services/aiProvider';
import { canManageGrowth, canReassignGrowth } from '../services/rbac';
import { getWorkspaceSetting } from './workspaceSettings';
import {
  GROWTH_PLAYBOOK_SETTING_KEY,
  loadGrowthPlaybook,
  normalizeGrowthPlaybook,
  type GrowthPlaybook,
} from '../services/growthPlaybook';
import {
  addOutreachSuppression,
  listOutreachSuppressions,
  normalizeSuppressionDomain,
  normalizeSuppressionEmail,
  removeOutreachSuppression,
} from '../services/outreachSuppression';
import { getGrowthInsights } from '../services/growthInsights';
import {
  isValidTimezone,
  normalizeCampaignSchedule,
  normalizeFollowUpDelayDays,
  normalizeSendDays,
  normalizeTimeHHMM,
} from '../services/outreachSchedule';
import {
  MeetingError,
  createManualMeeting,
  ensureBookingLink,
  getAgentBookingAvailability,
  getMeetingDetail,
  listMeetings,
  listUpcomingMeetings,
  reassignLeadOwner,
  reassignMeeting,
  updateBookingLink,
  updateMeeting,
} from '../services/meetings';
import { normalizeBookingAvailability } from '../services/meetingSchedule';
import {
  CalendarBlockError,
  createCalendarBlock,
  deleteCalendarBlock,
  listCalendarBlocks,
  updateCalendarBlock,
} from '../services/calendarBlocks';
import {
  OutreachError,
  normalizeDomainValue,
  processOutreachLead,
  sendOutreachDraft,
  websiteUrlFromInput,
} from '../services/outreachAgent';
import { isActiveWorkspaceUser } from '../services/workspaceUsers';
import { verifyEmailAddress } from '../services/emailVerification';
import { deepRegistrySearch, RegistryLookupError } from '../services/registryLookup';
import { EnrichmentError, cleanUnsentLeadsWithListclean, enrichLeadFromHunter, getProviderStatus, pollListcleanBatchJob, saveProviderSettings, startListcleanBatchClean, verifyLeadMailbox } from '../services/contactEnrichment';
import { listCampaignMailboxes, saveCampaignMailboxes, OutreachMailboxError } from '../services/outreachMailboxes';
import { AB_MIN_SAMPLE, normalizeAbSplit, normalizeCampaignAb, pickWinner, syncCampaignAbTest, type AbVariantStats } from '../services/growthAbTests';
import { discoverBusinesses, LeadDiscoveryError } from '../services/leadDiscovery';
import { getDiscoveryProviderStatuses, getManagedDiscoveryQuota, recordDiscoveryUsage, resolveDiscoveryKey, saveDiscoveryProviderSettings } from '../services/discoveryProviders';
import { writeAuditLog } from '../services/auditLog';

export const outreachRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.use(authMiddleware(true));
outreachRouter.use(moduleGate('growth'));

/** Growth belongs to paid plans that include campaign/outreach automation. */
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.use(async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const limits = await getPlanLimits(poolOf(req), req.auth!.plan.tier, req.auth!.accountId);
    if (!hasPlanFeature(limits, 'campaigns')) {
      res.status(402).json({
        error: 'Growth Agent is available on the Growth plan and above. Upgrade to unlock outreach.',
        code: 'FEATURE_NOT_INCLUDED',
        feature: 'campaigns',
      });
      return;
    }
    res.locals.growthLimits = limits;
    next();
  } catch (err) {
    logger.error({ err }, 'Failed to resolve Growth plan limits');
    res.status(500).json({ error: 'Could not verify plan access' });
  }
});

/** Approvals, sending, playbook/suppression config and live mutations are
 *  limited to workspace admins or roles granted `growth.manage`. */
function growthManagerOnly(req: AuthenticatedRequest, res: Response, next: () => void): void {
  if (!canManageGrowth(req.auth)) {
    res.status(403).json({
      error: 'Growth admin access required. Ask a workspace admin to grant the growth.manage permission.',
      code: 'GROWTH_FORBIDDEN',
    });
    return;
  }
  next();
}

/** Reassignment is supervisor-only (admin/super-admin or `growth.reassign`);
 *  `growth.manage` alone is intentionally not enough. */
function growthSupervisorOnly(req: AuthenticatedRequest, res: Response, next: () => void): void {
  if (!canReassignGrowth(req.auth)) {
    res.status(403).json({
      error: 'Supervisor access required to reassign customers or meetings.',
      code: 'GROWTH_REASSIGN_FORBIDDEN',
    });
    return;
  }
  next();
}

function canManageOtherCalendars(req: AuthenticatedRequest): boolean {
  return canManageGrowth(req.auth) || canReassignGrowth(req.auth);
}

function growthLimitsOf(res: Response): Awaited<ReturnType<typeof getPlanLimits>> {
  return res.locals.growthLimits as Awaited<ReturnType<typeof getPlanLimits>>;
}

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
  playbook: GrowthPlaybook,
): Promise<{ apiKey: string | null; aiAllowed: boolean }> {
  // Template-only mode skips OpenAI + credit consumption entirely.
  if (playbook.aiMode === 'templates') return { apiKey: null, aiAllowed: false };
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
           COUNT(*) FILTER (WHERE status = 'bounced')::int AS bounced,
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
outreachRouter.post('/import', growthManagerOnly, validate(importSchema), async (req: AuthenticatedRequest, res: Response) => {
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
    let normalized: Array<{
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
    // Do-not-contact list is checked before dedupe so suppressed contacts can
    // never be re-imported into a new campaign.
    let suppressedSkipped = 0;
    try {
      const suppressedRes = await pg.query<{ email: string | null; domain: string | null }>(
        `SELECT lower(email) AS email, lower(domain) AS domain FROM outreach_suppressions
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND ((email IS NOT NULL AND lower(email) = ANY($3::text[]))
             OR (domain IS NOT NULL AND lower(domain) = ANY($4::text[])))`,
        [accountId, workspaceId, emails, domains],
      );
      if (suppressedRes.rows.length > 0) {
        const blockedEmails = new Set(suppressedRes.rows.map((r) => r.email).filter((v): v is string => Boolean(v)));
        const blockedDomains = new Set(suppressedRes.rows.map((r) => r.domain).filter((v): v is string => Boolean(v)));
        normalized = normalized.filter((row) => {
          if ((row.contact_email && blockedEmails.has(row.contact_email)) || (row.domain && blockedDomains.has(row.domain))) {
            suppressedSkipped += 1;
            return false;
          }
          return true;
        });
        skipped += suppressedSkipped;
        if (normalized.length === 0) {
          res.status(422).json({
            error: `All of these contacts are on the do-not-contact list (${suppressedSkipped} skipped).`,
            code: 'OUTREACH_SUPPRESSED',
            skipped,
          });
          return;
        }
      }
    } catch { /* deploy lag: send-time suppression check remains authoritative */ }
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
    if (channelId) {
      await pg.query(
        `INSERT INTO outreach_campaign_mailboxes (campaign_id, account_id, workspace_id, channel_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (campaign_id, channel_id) DO NOTHING`,
        [campaign.id, accountId, workspaceId, channelId],
      ).catch(() => undefined);
    }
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
        `Imported ${leads.length} lead${leads.length === 1 ? '' : 's'} into ${campaignName}${skipped ? ` (${skipped} skipped${suppressedSkipped ? `, including ${suppressedSkipped} suppressed` : ''})` : ''}`,
        JSON.stringify({ imported: leads.length, skipped, suppressedSkipped }),
      ],
    ).catch(() => undefined);
    res.status(201).json({ campaign: { ...campaign, lead_count: leads.length, pending_count: leads.length }, imported: leads.length, skipped, suppressed: suppressedSkipped, leads });
  } catch (err) {
    logger.error({ err }, 'Failed to import outreach leads');
    res.status(500).json({ error: 'Failed to import leads' });
  }
});

interface InboxContactRow {
  id: string;
  contact_name: string | null;
  contact_email: string;
  phone: string | null;
  lifecycle_stage: string | null;
  company_name: string | null;
  owner_id: string | null;
  conversation_id: string | null;
  conversation_subject: string | null;
  conversation_count: number;
  last_message_at: string | null;
  created_at: string;
}

const INBOX_CONTACTS_SQL = `
  SELECT ct.id, ct.name AS contact_name, lower(btrim(ct.email)) AS contact_email,
         ct.phone, ct.lifecycle_stage, COALESCE(NULLIF(btrim(co.name), ''), NULL) AS company_name,
         ct.owner_id,
         cv.id AS conversation_id, cv.subject AS conversation_subject,
         COALESCE(cvc.count, 0)::int AS conversation_count,
         cv.last_message_at, ct.created_at
  FROM contacts ct
  LEFT JOIN companies co ON co.id = ct.company_id
  LEFT JOIN LATERAL (
    SELECT c.id, c.subject, c.last_message_at
    FROM conversations c
    WHERE c.account_id = ct.account_id
      AND c.workspace_id IS NOT DISTINCT FROM ct.workspace_id
      AND lower(COALESCE(c.participant_data->>'email', '')) = lower(ct.email)
    ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC
    LIMIT 1
  ) cv ON TRUE
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS count
    FROM conversations c
    WHERE c.account_id = ct.account_id
      AND c.workspace_id IS NOT DISTINCT FROM ct.workspace_id
      AND lower(COALESCE(c.participant_data->>'email', '')) = lower(ct.email)
  ) cvc ON TRUE
  WHERE ct.account_id = $1 AND ct.workspace_id IS NOT DISTINCT FROM $2::uuid
    AND ct.email IS NOT NULL AND btrim(ct.email) <> ''
    AND NOT EXISTS (
      SELECT 1 FROM outreach_leads ol
      WHERE ol.account_id = ct.account_id
        AND ol.workspace_id IS NOT DISTINCT FROM ct.workspace_id
        AND (ol.contact_id = ct.id OR lower(ol.contact_email) = lower(ct.email))
    )
    AND ($3::uuid[] IS NULL OR ct.id = ANY($3::uuid[]))
  ORDER BY COALESCE(cv.last_message_at, ct.created_at) DESC
  LIMIT 100`;

// GET /api/outreach/inbox-contacts — existing Contacts/Inbox people with an
// email who are not in Growth yet, so prior interactions are never invisible.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/inbox-contacts', async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const { rows } = await pg.query<InboxContactRow>(INBOX_CONTACTS_SQL, [accountId, workspaceId, null]);
    res.json({ contacts: rows, total: rows.length });
  } catch (err) {
    logger.error({ err }, 'Failed to load inbox contacts for Growth');
    res.status(500).json({ error: 'Failed to load Inbox contacts' });
  }
});

// POST /api/outreach/inbox-contacts/import — add selected (or all) existing
// Contacts/Inbox people to Growth under a campaign, linking their contact and
// latest conversation so replies stay in the same Inbox thread.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/inbox-contacts/import', growthManagerOnly, validate(z.object({
  contactIds: z.array(z.string().uuid()).max(100).optional(),
  campaignId: z.string().uuid().optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const body = req.body as { contactIds?: string[]; campaignId?: string };
  try {
    const contactsRes = await pg.query<InboxContactRow>(INBOX_CONTACTS_SQL, [accountId, workspaceId, body.contactIds?.length ? body.contactIds : null]);
    const contacts = contactsRes.rows;
    if (contacts.length === 0) {
      res.status(409).json({ error: 'Every Inbox contact with an email is already in Growth.', code: 'OUTREACH_DUPLICATES' });
      return;
    }
    // Check the do-not-contact list before importing (send-time check remains authoritative).
    const emails = contacts.map((c) => c.contact_email).filter(Boolean);
    const domains = emails.map((e) => normalizeDomainValue(e.split('@')[1] ?? '')).filter((d): d is string => Boolean(d));
    let blockedEmails = new Set<string>();
    let blockedDomains = new Set<string>();
    try {
      const sup = await pg.query<{ email: string | null; domain: string | null }>(
        `SELECT lower(email) AS email, lower(domain) AS domain FROM outreach_suppressions
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND ((email IS NOT NULL AND lower(email) = ANY($3::text[]))
             OR (domain IS NOT NULL AND lower(domain) = ANY($4::text[])))`,
        [accountId, workspaceId, emails, domains],
      );
      blockedEmails = new Set(sup.rows.map((r) => r.email).filter((v): v is string => Boolean(v)));
      blockedDomains = new Set(sup.rows.map((r) => r.domain).filter((v): v is string => Boolean(v)));
    } catch { /* deploy lag */ }
    let suppressed = 0;
    const eligible = contacts.filter((c) => {
      const domain = normalizeDomainValue(c.contact_email.split('@')[1] ?? '');
      if (blockedEmails.has(c.contact_email) || (domain && blockedDomains.has(domain))) {
        suppressed += 1;
        return false;
      }
      return true;
    });
    if (eligible.length === 0) {
      res.status(422).json({ error: `All of these contacts are on the do-not-contact list (${suppressed} skipped).`, code: 'OUTREACH_SUPPRESSED', skipped: suppressed });
      return;
    }
    let campaign: { id: string; name: string } | null = null;
    if (body.campaignId) {
      const camp = await pg.query<{ id: string; name: string }>(
        'SELECT id, name FROM outreach_campaigns WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1',
        [body.campaignId, accountId, workspaceId],
      );
      campaign = camp.rows[0] ?? null;
      if (!campaign) {
        res.status(404).json({ error: 'Campaign not found' });
        return;
      }
    } else {
      const existingCamp = await pg.query<{ id: string; name: string }>(
        `SELECT id, name FROM outreach_campaigns
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND name = 'Inbox contacts'
         ORDER BY created_at DESC LIMIT 1`,
        [accountId, workspaceId],
      );
      campaign = existingCamp.rows[0] ?? null;
      if (!campaign) {
        const created = await pg.query<{ id: string; name: string }>(
          `INSERT INTO outreach_campaigns (account_id, workspace_id, name, status, created_by)
           VALUES ($1, $2, 'Inbox contacts', 'active', $3::uuid) RETURNING id, name`,
          [accountId, workspaceId, req.auth!.userId],
        );
        campaign = created.rows[0] ?? null;
      }
    }
    if (!campaign) {
      res.status(500).json({ error: 'Could not create a campaign for Inbox contacts' });
      return;
    }
    const leads: Array<Record<string, unknown>> = [];
    for (const c of eligible) {
      const email = c.contact_email.trim().toLowerCase();
      const domain = normalizeDomainValue(email.split('@')[1] ?? '') || null;
      const company = (c.company_name || (domain ? titleCaseDomain(domain) : '') || c.contact_name || email).slice(0, 255);
      const reasons: string[] = ['Existing Inbox contact'];
      if (c.conversation_id) {
        reasons.push(c.conversation_subject ? `Conversation: ${String(c.conversation_subject).slice(0, 120)}` : 'Has an existing conversation thread');
      }
      const status = c.conversation_id ? 'qualified' : 'new';
      const score = c.conversation_id ? 70 : null;
      const ins = await pg.query<Record<string, unknown>>(
        `INSERT INTO outreach_leads (
           campaign_id, account_id, workspace_id, contact_id, conversation_id,
           company_name, domain, contact_name, contact_email, source, source_ref,
           status, score, fit_reasons, owner_id, created_by, last_activity_at
         ) VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid,
                   $6, $7, $8, $9, 'inbox', $10,
                   $11, $12, $13::jsonb, COALESCE($14::uuid, $15::uuid), $15::uuid, NOW())
         RETURNING *`,
        [
          campaign.id, accountId, workspaceId, c.id, c.conversation_id,
          company, domain, c.contact_name, email, `inbox-contact:${c.id}`,
          status, score, JSON.stringify(reasons), c.owner_id, req.auth!.userId,
        ],
      );
      if (ins.rows[0]) leads.push(ins.rows[0]);
    }
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3::uuid, $4::uuid, 'contacts.imported', $5, $6::jsonb)`,
      [
        accountId, workspaceId, campaign.id, req.auth!.userId,
        `Imported ${leads.length} existing Inbox contact${leads.length === 1 ? '' : 's'} into ${campaign.name}${suppressed ? ` (${suppressed} suppressed skipped)` : ''}`,
        JSON.stringify({ imported: leads.length, suppressed }),
      ],
    ).catch(() => undefined);
    res.status(201).json({
      campaign: { ...campaign, lead_count: leads.length, pending_count: leads.filter((l) => l.status === 'new').length },
      imported: leads.length, skipped: suppressed, suppressed, leads,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to import Inbox contacts into Growth');
    res.status(500).json({ error: 'Failed to import Inbox contacts' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/campaigns/:id/run', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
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
    const limits = growthLimitsOf(res);
    let apiKey = '';
    try { apiKey = await resolveOpenAiKey(poolOf(req), accountId); } catch { apiKey = ''; }
    const brandVoice = await getWorkspaceSetting<Record<string, unknown> | null>(pg, workspaceId, 'brandvoice', null);
    const playbook = await loadGrowthPlaybook(pg, workspaceId);
    const senderName = await senderNameOf(pg, req);
    let processed = 0; let qualified = 0; let rejected = 0; let failed = 0;
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < ids.length) {
        const leadId = ids[cursor++];
        try {
          const ai = await aiContextForLead(req, pg, apiKey, limits, playbook);
          const result = await processOutreachLead(pg, leadId, {
            accountId, workspaceId, userId: req.auth!.userId, campaignName: campaign.name,
            senderName, apiKey: ai.apiKey, aiAllowed: ai.aiAllowed, brandVoice, playbook,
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
outreachRouter.post('/leads/:id/research', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const limits = growthLimitsOf(res);
    let apiKey = '';
    try { apiKey = await resolveOpenAiKey(poolOf(req), accountId); } catch { apiKey = ''; }
    const brandVoice = await getWorkspaceSetting<Record<string, unknown> | null>(pg, workspaceId, 'brandvoice', null);
    const playbook = await loadGrowthPlaybook(pg, workspaceId);
    const ai = await aiContextForLead(req, pg, apiKey, limits, playbook);
    const senderName = await senderNameOf(pg, req);
    const result = await processOutreachLead(pg, req.params.id, {
      accountId, workspaceId, userId: req.auth!.userId, senderName, apiKey: ai.apiKey, aiAllowed: ai.aiAllowed, brandVoice, playbook,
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

// POST /leads/:id/verify-email — verify deliverability/role of the saved email.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/verify-email', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const leadRes = await pg.query<{ id: string; contact_email: string | null }>(
      `SELECT id, contact_email FROM outreach_leads
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    const lead = leadRes.rows[0];
    if (!lead) { res.status(404).json({ error: 'Lead not found' }); return; }
    const email = (lead.contact_email ?? '').trim().toLowerCase();
    if (!email) { res.status(422).json({ error: 'Add a business email before verifying it.', code: 'OUTREACH_EMAIL_MISSING' }); return; }
    const verification = await verifyEmailAddress(email);
    const updated = await pg.query<Record<string, unknown>>(
      `UPDATE outreach_leads
       SET email_status = $2, email_verified_at = NOW(), email_status_note = $3, updated_at = NOW()
       WHERE id = $1::uuid AND account_id = $4
       RETURNING *`,
      [lead.id, verification.status, verification.reason, accountId],
    );
    res.json({ lead: updated.rows[0] ?? { ...lead, email_status: verification.status, email_status_note: verification.reason }, verification });
  } catch (err) {
    logger.error({ err }, 'Failed to verify outreach lead email');
    res.status(500).json({ error: 'Failed to verify email' });
  }
});

const verifyMailboxSchema = z.object({
  provider: z.enum(['hunter', 'listclean']).optional(),
});

// POST /leads/:id/verify-mailbox — paid mailbox-level check through Hunter.io
// or Listclean (only runs on explicit click with the workspace's own credits).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/verify-mailbox', growthManagerOnly, validate(verifyMailboxSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as z.infer<typeof verifyMailboxSchema>;
    const result = await verifyLeadMailbox(pgOf(req), {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null,
      userId: req.auth!.userId, leadId: req.params.id, provider: body.provider,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof EnrichmentError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to check lead mailbox');
    res.status(500).json({ error: 'Could not check mailbox with the paid provider' });
  }
});

const cleanLeadsSchema = z.object({
  campaignId: z.string().uuid().nullable().optional(),
  limit: z.number().int().min(1).max(10).optional(),
});

// POST /providers/listclean/clean-leads — explicit-click bulk clean (max 10
// unsent leads per run) using the workspace's Listclean credits.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/providers/listclean/clean-leads', growthManagerOnly, validate(cleanLeadsSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as z.infer<typeof cleanLeadsSchema>;
    const result = await cleanUnsentLeadsWithListclean(pgOf(req), {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null,
      userId: req.auth!.userId, campaignId: body.campaignId ?? null, limit: body.limit,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof EnrichmentError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to bulk clean leads with Listclean');
    res.status(500).json({ error: 'Could not clean leads with Listclean' });
  }
});

const batchCleanSchema = z.object({
  campaignId: z.string().uuid().nullable().optional(),
  limit: z.number().int().min(1).max(3000).optional(),
});

// POST /providers/listclean/batch-clean — create an async Listclean batch job
// for up to 3,000 unsent leads; poll GET /providers/listclean/jobs/:id.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/providers/listclean/batch-clean', growthManagerOnly, validate(batchCleanSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as z.infer<typeof batchCleanSchema>;
    const job = await startListcleanBatchClean(pgOf(req), {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null,
      userId: req.auth!.userId, campaignId: body.campaignId ?? null, limit: body.limit,
    });
    res.status(201).json({ job });
  } catch (err) {
    if (err instanceof EnrichmentError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to start Listclean batch clean');
    res.status(500).json({ error: 'Could not start Listclean batch clean' });
  }
});

// GET /providers/listclean/jobs/:id — poll/refresh one batch-clean job.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/providers/listclean/jobs/:id', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const job = await pollListcleanBatchJob(pgOf(req), {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null, jobId: req.params.id,
    });
    res.json({ job });
  } catch (err) {
    if (err instanceof EnrichmentError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to poll Listclean batch clean job');
    res.status(500).json({ error: 'Could not check Listclean batch clean job' });
  }
});

// GET /registry-search?company=... — UK Companies House deep search when key
// is configured, otherwise official registry links + fee notes.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/registry-search', async (req: AuthenticatedRequest, res: Response) => {
  const company = typeof req.query.company === 'string' ? req.query.company : '';
  try {
    let registryKey: string | undefined;
    try {
      const resolved = await resolveDiscoveryKey(pgOf(req), req.auth?.workspaceId ?? null, 'companies_house');
      registryKey = resolved.key ?? undefined;
    } catch { /* env fallback inside deepRegistrySearch */ }
    const result = await deepRegistrySearch(company, registryKey ? { apiKey: registryKey } : {});
    res.json(result);
  } catch (err) {
    if (err instanceof RegistryLookupError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, 'Failed to search company registry');
    res.status(500).json({ error: 'Could not search company registry' });
  }
});

// GET /providers — paid enrichment provider status for this workspace (no key returned).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/providers', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const status = await getProviderStatus(pgOf(req), req.auth!.workspaceId ?? null);
    res.json(status);
  } catch (err) {
    logger.error({ err }, 'Failed to load enrichment providers');
    res.status(500).json({ error: 'Could not load enrichment providers' });
  }
});

const providerSettingsSchema = z.object({
  hunterApiKey: z.string().max(300).optional(),
  hunterEnabled: z.boolean().optional(),
  clearHunterKey: z.boolean().optional(),
  listcleanApiKey: z.string().max(300).optional(),
  listcleanEnabled: z.boolean().optional(),
  clearListcleanKey: z.boolean().optional(),
}).refine((v) => (
  v.hunterApiKey !== undefined || v.hunterEnabled !== undefined || v.clearHunterKey !== undefined
  || v.listcleanApiKey !== undefined || v.listcleanEnabled !== undefined || v.clearListcleanKey !== undefined
), { message: 'No provider settings to update' });

// PUT /providers — save encrypted Hunter.io / Listclean keys + toggles (admin only).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.put('/providers', growthManagerOnly, validate(providerSettingsSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const status = await saveProviderSettings(pgOf(req), req.auth!.workspaceId ?? null, req.body as z.infer<typeof providerSettingsSchema>);
    await pgOf(req).query(
      `INSERT INTO outreach_activities (account_id, workspace_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, 'providers.updated', 'Updated paid contact provider settings', $4::jsonb)`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null, req.auth!.userId, JSON.stringify({
        hunter: { enabled: status.providers.hunter.enabled, configured: status.providers.hunter.configured },
        listclean: { enabled: status.providers.listclean.enabled, configured: status.providers.listclean.configured },
      })],
    ).catch(() => undefined);
    res.json(status);
  } catch (err) {
    if (err instanceof EnrichmentError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to save enrichment providers');
    res.status(500).json({ error: 'Could not save enrichment providers' });
  }
});

// POST /leads/:id/enrich — paid Hunter.io domain search (only on explicit click).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/enrich', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await enrichLeadFromHunter(pgOf(req), {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null,
      userId: req.auth!.userId, leadId: req.params.id,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof EnrichmentError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to enrich outreach lead');
    res.status(500).json({ error: 'Could not search contact provider' });
  }
});

const linkedinTouchSchema = z.object({
  note: z.string().max(1200).optional(),
  method: z.enum(['connection', 'message', 'inmail', 'other']).optional(),
  followUpAt: z.string().max(64).nullable().optional(),
}).refine((v) => Boolean(v.note?.trim() || v.followUpAt), { message: 'Add a note or a follow-up reminder.' });

// POST /leads/:id/linkedin-touch — log manual LinkedIn outreach and optional CRM reminder.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/linkedin-touch', growthManagerOnly, validate(linkedinTouchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const body = req.body as z.infer<typeof linkedinTouchSchema>;
  try {
    const leadRes = await pg.query<{
      id: string; campaign_id: string; contact_id: string | null; owner_id: string | null;
      company_name: string; contact_name: string | null;
    }>(
      `SELECT id, campaign_id, contact_id, owner_id, company_name, contact_name
       FROM outreach_leads
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    const lead = leadRes.rows[0];
    if (!lead) { res.status(404).json({ error: 'Lead not found' }); return; }
    let followUpWhen: Date | null = null;
    if (body.followUpAt) {
      followUpWhen = new Date(body.followUpAt);
      if (Number.isNaN(followUpWhen.getTime())) { res.status(422).json({ error: 'Choose a valid follow-up date/time.' }); return; }
      if (followUpWhen.getTime() <= Date.now()) { res.status(422).json({ error: 'Follow-up reminder must be in the future.' }); return; }
    }
    const method = body.method ?? 'message';
    const note = body.note?.trim().slice(0, 1200) || '';
    let task: Record<string, unknown> | null = null;
    if (followUpWhen) {
      const taskRes = await pg.query<Record<string, unknown>>(
        `INSERT INTO crm_tasks (
           account_id, workspace_id, contact_id, title, notes, due_at, status, priority, assigned_to, created_by
         ) VALUES ($1, $2, $3::uuid, $4, $5, $6, 'open', 'normal', $7::uuid, $8::uuid)
         RETURNING *`,
        [
          accountId, workspaceId, lead.contact_id ?? null,
          `LinkedIn follow-up: ${lead.company_name}`.slice(0, 255),
          [lead.contact_name ? `Contact: ${lead.contact_name}` : '', note ? `Last note: ${note}` : ''].filter(Boolean).join('\n').slice(0, 2000) || null,
          followUpWhen, lead.owner_id || req.auth!.userId, req.auth!.userId,
        ],
      );
      task = taskRes.rows[0] ?? null;
    }
    const activityRes = await pg.query<Record<string, unknown>>(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, $5, 'linkedin.touched', $6, $7::jsonb)
       RETURNING *`,
      [
        accountId, workspaceId, lead.campaign_id, lead.id, req.auth!.userId,
        `LinkedIn ${method} logged for ${lead.company_name}${note ? `: ${note}` : ''}`.slice(0, 500),
        JSON.stringify({ method, note: note || null, followUpAt: followUpWhen?.toISOString() ?? null, taskId: (task?.id as string | undefined) ?? null }),
      ],
    );
    await pg.query(`UPDATE outreach_leads SET last_activity_at = NOW(), updated_at = NOW() WHERE id = $1::uuid AND account_id = $2`, [lead.id, accountId]).catch(() => undefined);
    res.status(201).json({ activity: activityRes.rows[0] ?? null, task });
  } catch (err) {
    logger.error({ err }, 'Failed to log LinkedIn touch');
    res.status(500).json({ error: 'Failed to log LinkedIn touch' });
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
outreachRouter.patch('/leads/:id', growthManagerOnly, validate(leadPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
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
    sets.push(
      'email_status = NULL', 'email_verified_at = NULL', 'email_status_note = NULL',
      'soft_bounce_count = 0', 'last_soft_bounce_at = NULL', 'bounce_paused_at = NULL',
      'bounce_type = NULL', 'bounce_note = NULL', 'bounced_at = NULL',
      "status = CASE WHEN status = 'bounced' THEN 'qualified' ELSE status END",
    );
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
  const email = String(lead.contact_email ?? '').trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new OutreachError(422, 'OUTREACH_EMAIL_REQUIRED', 'Add a business email for this lead before approving it.');
  }
  if (lead.email_status !== 'valid' && lead.email_status !== 'role_based') {
    const verification = await verifyEmailAddress(email);
    await pg.query(
      `UPDATE outreach_leads SET email_status = $2, email_verified_at = NOW(), email_status_note = $3 WHERE id = $1::uuid`,
      [lead.id, verification.status, verification.reason],
    ).catch(() => undefined);
    if (verification.status === 'invalid') {
      throw new OutreachError(422, 'OUTREACH_EMAIL_INVALID', `${verification.reason} Update the email or choose a verified business address before approving.`);
    }
  }
  const draftCount = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM outreach_drafts WHERE lead_id = $1', [lead.id]);
  if ((draftCount.rows[0]?.count ?? 0) === 0) {
    throw new OutreachError(409, 'OUTREACH_NO_DRAFTS', 'Run the agent on this lead before approving.');
  }
  const updated = await pg.query<Record<string, unknown>>(
    `UPDATE outreach_leads SET status = 'approved', approved_at = COALESCE(approved_at, NOW()), approved_by = COALESCE(approved_by, $2::uuid), owner_id = COALESCE(owner_id, $2::uuid), updated_at = NOW(), last_activity_at = NOW()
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
outreachRouter.post('/leads/bulk-approve', growthManagerOnly, validate(z.object({ leadIds: z.array(z.string().uuid()).min(1).max(100) })), async (req: AuthenticatedRequest, res: Response) => {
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
      `UPDATE outreach_leads SET status = 'approved', approved_at = COALESCE(approved_at, NOW()), approved_by = COALESCE(approved_by, $3::uuid), owner_id = COALESCE(owner_id, $3::uuid), updated_at = NOW(), last_activity_at = NOW()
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
outreachRouter.post('/leads/:id/approve', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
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
  const leadRes = await pg.query<Record<string, unknown> & { id: string; company_name: string; campaign_id: string }>(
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
  if (status === 'unsubscribed') {
    await addOutreachSuppression(pg, {
      accountId,
      workspaceId,
      email: typeof lead.contact_email === 'string' ? lead.contact_email : null,
      domain: typeof lead.domain === 'string' ? lead.domain : null,
      reason: 'manual_unsubscribe',
      source: 'growth_ui',
      leadId: lead.id,
      createdBy: req.auth!.userId,
    });
  }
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
outreachRouter.post('/leads/:id/reject', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
  try { res.json(await closeLead(req, 'rejected')); }
  catch (err) {
    if (err instanceof OutreachError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to reject outreach lead');
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/unsubscribe', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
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
outreachRouter.patch('/drafts/:id', growthManagerOnly, validate(draftPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const body = req.body as z.infer<typeof draftPatchSchema>;
  try {
    const draftRes = await pg.query<Record<string, unknown> & {
      status: string; lead_id: string; lead_status: string; campaign_id: string; lead_company_name: string;
    }>(
      `SELECT d.*, l.account_id, l.workspace_id, l.status AS lead_status,
              l.campaign_id, l.company_name AS lead_company_name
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
    if (['replied', 'unsubscribed', 'rejected', 'bounced'].includes(draft.lead_status)) {
      res.status(409).json({ error: 'This lead is closed — drafts can no longer be edited.' });
      return;
    }
    const nextSubject = body.subject !== undefined ? body.subject.trim() : null;
    const nextBody = body.body !== undefined ? body.body.trim() : null;
    const updated = await pg.query<Record<string, unknown>>(
      `UPDATE outreach_drafts SET
         original_subject = COALESCE(original_subject, subject),
         original_body = COALESCE(original_body, body),
         subject = COALESCE($1, subject),
         body = COALESCE($2, body),
         edit_count = COALESCE(edit_count, 0) + 1,
         edited_at = NOW(),
         updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [nextSubject, nextBody, req.params.id],
    );
    await pg.query(
      `UPDATE outreach_leads SET last_activity_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [draft.lead_id],
    ).catch(() => undefined);
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, $5, 'draft.edited', $6, $7::jsonb)`,
      [
        accountId, workspaceId, draft.campaign_id, draft.lead_id, req.auth!.userId,
        `Edited draft ${Number(draft.step) === 1 ? 'Email 1' : `step ${Number(draft.step)}`} for ${draft.lead_company_name || 'lead'} — human edits help future drafts`,
        JSON.stringify({ draftId: draft.id, step: draft.step, subjectChanged: nextSubject !== null, bodyChanged: nextBody !== null }),
      ],
    ).catch(() => undefined);
    res.json({ draft: updated.rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update outreach draft');
    res.status(500).json({ error: 'Failed to save draft' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/send', growthManagerOnly, validate(z.object({ draftId: z.string().uuid().nullable().optional(), channelId: z.string().uuid().nullable().optional() })), async (req: AuthenticatedRequest, res: Response) => {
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

// ── Phase 2: Playbook (agent skills) ────────────────────────────────
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/playbook', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const workspaceId = req.auth!.workspaceId ?? null;
    const playbook = await loadGrowthPlaybook(pgOf(req), workspaceId);
    res.json({ playbook });
  } catch (err) {
    logger.error({ err }, 'Failed to load Growth playbook');
    res.status(500).json({ error: 'Failed to load Growth playbook' });
  }
});

const playbookPatchSchema = z.object({
  idealCustomer: z.string().max(1000).optional(),
  offer: z.string().max(1000).optional(),
  proofPoints: z.string().max(2000).optional(),
  tone: z.string().max(500).optional(),
  cta: z.string().max(500).optional(),
  bannedClaims: z.string().max(1000).optional(),
  language: z.string().max(80).optional(),
  aiMode: z.enum(['ai', 'templates']).optional(),
  dailySendLimit: z.number().int().min(1).max(200).optional(),
  qualifyThreshold: z.number().int().min(0).max(100).optional(),
  firstEmailSubject: z.string().max(250).optional(),
  firstEmailBody: z.string().max(4000).optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'No playbook fields to update' });

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.put('/playbook', growthManagerOnly, validate(playbookPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const accountId = req.auth!.accountId;
  const workspaceId = req.auth!.workspaceId ?? null;
  if (!workspaceId) {
    res.status(422).json({ error: 'Select a workspace before saving a Growth playbook.' });
    return;
  }
  try {
    const current = await loadGrowthPlaybook(pg, workspaceId);
    const playbook = normalizeGrowthPlaybook({ ...current, ...(req.body as Partial<GrowthPlaybook>) });
    await pg.query(
      `INSERT INTO workspace_settings (workspace_id, key, value, updated_at)
       VALUES ($1, $2, $3::jsonb, NOW())
       ON CONFLICT (workspace_id, key) DO UPDATE SET value = $3::jsonb, updated_at = NOW()`,
      [workspaceId, GROWTH_PLAYBOOK_SETTING_KEY, JSON.stringify(playbook)],
    );
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, 'playbook.updated', $4, $5::jsonb)`,
      [accountId, workspaceId, req.auth!.userId, 'Updated Growth playbook (agent skills, AI mode and daily send cap)', JSON.stringify({ aiMode: playbook.aiMode, dailySendLimit: playbook.dailySendLimit })],
    ).catch(() => undefined);
    res.json({ playbook });
  } catch (err) {
    logger.error({ err }, 'Failed to save Growth playbook');
    res.status(500).json({ error: 'Failed to save Growth playbook' });
  }
});

// ── Phase 2: Insights (learning + cost transparency) ───────────────
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/insights', async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const limits = growthLimitsOf(res);
    const insights = await getGrowthInsights(pgOf(req), {
      accountId, workspaceId, limits: { aiCredits: limits.aiCredits },
    });
    res.json(insights);
  } catch (err) {
    logger.error({ err }, 'Failed to load Growth insights');
    res.status(500).json({ error: 'Failed to load Growth insights' });
  }
});

// ── Phase 2: Suppression / do-not-contact list ──────────────────────
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/suppressions', async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const suppressions = await listOutreachSuppressions(pgOf(req), accountId, workspaceId);
    res.json({ suppressions });
  } catch (err) {
    logger.error({ err }, 'Failed to list Growth suppressions');
    res.status(500).json({ error: 'Failed to load the do-not-contact list' });
  }
});

const suppressionSchema = z.object({
  email: z.string().max(320).optional(),
  domain: z.string().max(255).optional(),
  reason: z.string().max(80).optional(),
  note: z.string().max(500).optional(),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/suppressions', growthManagerOnly, validate(suppressionSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const input = req.body as z.infer<typeof suppressionSchema>;
  const email = normalizeSuppressionEmail(input.email);
  const domain = normalizeSuppressionDomain(input.domain);
  if (!email && !domain) {
    res.status(422).json({ error: 'Enter a valid email address or domain to suppress.' });
    return;
  }
  try {
    const suppression = await addOutreachSuppression(pg, {
      accountId, workspaceId, email, domain,
      reason: input.reason || 'manual', note: input.note || null, source: 'growth_ui',
      createdBy: req.auth!.userId,
    });
    if (!suppression) {
      res.status(422).json({ error: 'Could not add this contact to the do-not-contact list.' });
      return;
    }
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, 'suppression.added', $4, $5::jsonb)`,
      [
        accountId, workspaceId, req.auth!.userId,
        `Added ${email || domain} to the do-not-contact list${input.reason ? ` (${input.reason})` : ''}`,
        JSON.stringify({ suppressionId: suppression.id, email, domain }),
      ],
    ).catch(() => undefined);
    res.status(201).json({ suppression });
  } catch (err) {
    logger.error({ err }, 'Failed to add Growth suppression');
    res.status(500).json({ error: 'Failed to add the suppression' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.delete('/suppressions/:id', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) {
    res.status(404).json({ error: 'Suppression not found' });
    return;
  }
  try {
    const deleted = await removeOutreachSuppression(pgOf(req), req.params.id, accountId, workspaceId);
    if (!deleted) {
      res.status(404).json({ error: 'Suppression not found' });
      return;
    }
    await pgOf(req).query(
      `INSERT INTO outreach_activities (account_id, workspace_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, 'suppression.removed', $4, $5::jsonb)`,
      [accountId, workspaceId, req.auth!.userId, 'Removed a contact from the do-not-contact list', JSON.stringify({ suppressionId: req.params.id })],
    ).catch(() => undefined);
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to remove Growth suppression');
    res.status(500).json({ error: 'Failed to remove the suppression' });
  }
});

// ── Phase 3A: campaign schedule, calendar & draft scheduling ────────
const campaignScheduleSchema = z.object({
  timezone: z.string().max(64).optional(),
  sendWindowStart: z.string().max(5).optional(),
  sendWindowEnd: z.string().max(5).optional(),
  sendDays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  followUpDelayDays: z.number().int().min(0).max(60).optional(),
  autoFollowups: z.boolean().optional(),
  abTestEnabled: z.boolean().optional(),
  abSubjectB: z.string().max(250).nullable().optional(),
  abBodyB: z.string().max(12000).nullable().optional(),
  abFollowupSubjectB: z.string().max(250).nullable().optional(),
  abFollowupBodyB: z.string().max(12000).nullable().optional(),
  abFollowup2SubjectB: z.string().max(250).nullable().optional(),
  abFollowup2BodyB: z.string().max(12000).nullable().optional(),
  abAutoWinner: z.boolean().optional(),
  abSplitPercent: z.number().int().min(5).max(95).optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'No schedule fields to update' });

const discoverSchema = z.object({
  query: z.string().min(2).max(120),
  location: z.string().min(2).max(160),
  radiusKm: z.number().min(1).max(50).optional(),
  limit: z.number().int().min(1).max(40).optional(),
  provider: z.enum(['osm', 'google_places', 'foursquare', 'apollo', 'brave_search', 'companies_house']).optional(),
});

// GET /discover/providers — discovery sources available for this workspace.
// Workspace-admin keys take precedence; server env keys are optional fallback.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/discover/providers', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = pgOf(req);
    const providers = await getDiscoveryProviderStatuses(pg, req.auth!.workspaceId ?? null);
    const managed = await getManagedDiscoveryQuota(pg, req.auth!.accountId, req.auth!.workspaceId ?? null);
    res.json({ providers, managed });
  } catch (err) {
    logger.error({ err }, 'Failed to load discovery providers');
    res.status(500).json({ error: 'Could not load discovery providers' });
  }
});

const discoveryProviderPatchSchema = z.object({
  apiKey: z.string().max(400).optional(),
  enabled: z.boolean().optional(),
  clearKey: z.boolean().optional(),
});
const discoveryProvidersSaveSchema = z.object({
  providers: z.object({
    google_places: discoveryProviderPatchSchema.optional(),
    foursquare: discoveryProviderPatchSchema.optional(),
    apollo: discoveryProviderPatchSchema.optional(),
    brave_search: discoveryProviderPatchSchema.optional(),
    companies_house: discoveryProviderPatchSchema.optional(),
  }).refine((v) => Object.values(v).some((p) => p && (p.apiKey !== undefined || p.enabled !== undefined || p.clearKey !== undefined)), { message: 'No discovery provider settings to update' }),
});

// PUT /discover/providers — workspace admin saves encrypted keys + enable
// toggles for discovery providers (Growth → Playbook).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.put('/discover/providers', growthManagerOnly, validate(discoveryProvidersSaveSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = req.body as z.infer<typeof discoveryProvidersSaveSchema>;
    const providers = await saveDiscoveryProviderSettings(pgOf(req), req.auth!.workspaceId ?? null, body);
    await pgOf(req).query(
      `INSERT INTO outreach_activities (account_id, workspace_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, 'providers.discovery_updated', 'Updated paid discovery provider settings', $4::jsonb)`,
      [
        req.auth!.accountId, req.auth!.workspaceId ?? null, req.auth!.userId,
        JSON.stringify({
          configured: Object.fromEntries(providers.map((p) => [p.key, { configured: p.configured, source: p.source }])),
        }),
      ],
    ).catch(() => undefined);
    const managed = await getManagedDiscoveryQuota(pgOf(req), req.auth!.accountId, req.auth!.workspaceId ?? null);
    res.json({ providers, managed });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 500;
    if (status === 422) { res.status(422).json({ error: (err as Error).message, code: (err as { code?: string }).code || 'DISCOVERY_KEY_INVALID' }); return; }
    logger.error({ err }, 'Failed to save discovery providers');
    res.status(500).json({ error: 'Could not save discovery providers' });
  }
});

// POST /discover — local business discovery through OSM or a configured provider.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/discover', growthManagerOnly, validate(discoverSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = pgOf(req);
    const body = req.body as z.infer<typeof discoverSchema>;
    const provider = body.provider ?? 'osm';
    let apiKey: string | undefined;
    let source: 'workspace' | 'platform' | 'server' | 'none' = 'none';
    if (provider !== 'osm') {
      const resolved = await resolveDiscoveryKey(pg, req.auth!.workspaceId ?? null, provider);
      if (!resolved.key) {
        res.status(422).json({
          error: `${provider.replace(/_/g, ' ')} discovery needs an API key. A workspace admin can add it in Growth → Playbook, or the server can provide a managed fallback key.`,
          code: 'DISCOVERY_PROVIDER_NOT_CONFIGURED',
        });
        return;
      }
      apiKey = resolved.key;
      source = resolved.source;
      if (source !== 'workspace') {
        const quota = await getManagedDiscoveryQuota(pg, req.auth!.accountId, req.auth!.workspaceId ?? null);
        if (!quota.enabled) {
          res.status(402).json({
            error: 'Platform-managed discovery is not included in this workspace plan. Add your own provider key in Growth → Playbook or upgrade your plan.',
            code: 'MANAGED_DISCOVERY_NOT_INCLUDED',
            feature: 'managed_discovery',
          });
          return;
        }
        if (!quota.allowed) {
          res.status(429).json({
            error: `Monthly managed discovery search limit reached (${quota.limit ?? 0}). Add your own workspace key or ask an admin to raise the workspace limit.`,
            code: 'DISCOVERY_QUOTA_EXCEEDED',
            limit: quota.limit,
            used: quota.used,
          });
          return;
        }
      }
    }
    const result = await discoverBusinesses({ ...body, provider }, { apiKey });
    await recordDiscoveryUsage(pg, {
      accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null,
      provider, source: source === 'none' ? 'workspace' : source,
      actorUserId: req.auth!.userId, resultsCount: result.candidates.length,
      query: body.query, location: body.location,
    });
    if (source === 'platform' || source === 'server') {
      await writeAuditLog(pg as unknown as Pool, req.auth, req, {
        action: 'growth.discovery_managed_search',
        entityType: 'workspace',
        entityId: req.auth!.workspaceId ?? null,
        summary: `Used platform-managed ${provider} discovery (${result.candidates.length} results)`,
        metadata: { provider, source, resultCount: result.candidates.length },
      });
    }
    res.json(result);
  } catch (err) {
    if (err instanceof LeadDiscoveryError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Lead discovery failed');
    res.status(500).json({ error: 'Could not search for local businesses' });
  }
});

// GET /campaigns/:id/mailboxes — connected mailboxes + rotation/warm-up state.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/campaigns/:id/mailboxes', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const camp = await pg.query<{ id: string }>(
      `SELECT id FROM outreach_campaigns
       WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    if (camp.rows.length === 0) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    const mailboxes = await listCampaignMailboxes(pg, { accountId, workspaceId, campaignId: req.params.id });
    res.json({ mailboxes });
  } catch (err) {
    logger.error({ err }, 'Failed to load campaign mailboxes');
    res.status(500).json({ error: 'Failed to load campaign mailboxes' });
  }
});

const campaignMailboxSchema = z.object({
  mailboxes: z.array(z.object({
    channelId: z.string().uuid(),
    enabled: z.boolean().optional(),
    warmupEnabled: z.boolean().optional(),
    warmupStartLimit: z.number().int().min(1).max(500).optional(),
    warmupStep: z.number().int().min(0).max(200).optional(),
    warmupMax: z.number().int().min(1).max(2000).optional(),
  })).max(10),
});

// PUT /campaigns/:id/mailboxes — attach/rotate mailboxes and warm-up ramps.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.put('/campaigns/:id/mailboxes', growthManagerOnly, validate(campaignMailboxSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const body = req.body as z.infer<typeof campaignMailboxSchema>;
    const mailboxes = await saveCampaignMailboxes(pg, {
      accountId, workspaceId, campaignId: req.params.id,
    }, body.mailboxes);
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, 'campaign.mailboxes_updated', $5, $6::jsonb)`,
      [
        accountId, workspaceId, req.params.id, req.auth!.userId,
        `Updated campaign mailboxes: ${mailboxes.filter((m) => m.selected).map((m) => `${m.name}${m.warmupEnabled ? ` (warm-up ${m.warmupStartLimit}+${m.warmupStep}/d max ${m.warmupMax})` : ''}`).join(', ')}`.slice(0, 500),
        JSON.stringify({ mailboxCount: mailboxes.filter((m) => m.selected).length }),
      ],
    ).catch(() => undefined);
    res.json({ mailboxes });
  } catch (err) {
    if (err instanceof OutreachMailboxError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'Failed to update campaign mailboxes');
    res.status(500).json({ error: 'Failed to update campaign mailboxes' });
  }
});

// POST /campaigns/:id/ab-winner — apply the statistically leading A/B variant
// to future leads in this campaign when each variant has enough sends.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/campaigns/:id/ab-winner', growthManagerOnly, async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const campRes = await pg.query<Record<string, unknown> & { id: string; name: string }>(
      `SELECT * FROM outreach_campaigns
       WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    const camp = campRes.rows[0];
    if (!camp) { res.status(404).json({ error: 'Campaign not found' }); return; }
    const ab = normalizeCampaignAb(camp);
    const statsRes = await pg.query<{ variant: string; leads: number; sent: number; replied: number; hot: number; bounced: number }>(
      `SELECT l.ab_variant AS variant,
              COUNT(*)::int AS leads,
              COUNT(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM outreach_drafts d WHERE d.lead_id = l.id AND d.status = 'sent'
              ))::int AS sent,
              COUNT(*) FILTER (WHERE l.status = 'replied')::int AS replied,
              COUNT(*) FILTER (WHERE l.is_hot = TRUE)::int AS hot,
              COUNT(*) FILTER (WHERE l.status = 'bounced')::int AS bounced
       FROM outreach_leads l
       WHERE l.campaign_id = $1 AND l.account_id = $2 AND l.ab_variant IN ('A', 'B')
       GROUP BY l.ab_variant ORDER BY l.ab_variant ASC`,
      [camp.id, accountId],
    );
    const ratio = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 1000 : 0);
    const variants: AbVariantStats[] = statsRes.rows.map((row) => {
      const variant = row.variant === 'B' ? 'B' : 'A';
      const sent = Number(row.sent ?? 0);
      const replied = Number(row.replied ?? 0);
      const bounced = Number(row.bounced ?? 0);
      return {
        variant, leads: Number(row.leads ?? 0), sent, replied, hot: Number(row.hot ?? 0), bounced,
        reply_rate: ratio(replied, sent), bounce_rate: ratio(bounced, sent),
      };
    });
    const winner = pickWinner(variants, AB_MIN_SAMPLE);
    if (!winner) {
      res.status(422).json({
        error: `Need at least ${AB_MIN_SAMPLE} sent emails per variant before applying a winner.`,
        code: 'AB_WINNER_SAMPLE_TOO_SMALL',
        min_sample: AB_MIN_SAMPLE,
      });
      return;
    }
    if (winner === 'B' && !ab.subjectB) {
      res.status(422).json({ error: 'Variant B has no subject configured.', code: 'OUTREACH_AB_SUBJECT_REQUIRED' });
      return;
    }
    const updated = await pg.query<Record<string, unknown>>(
      `UPDATE outreach_campaigns SET ab_winner = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [camp.id, winner],
    );
    await syncCampaignAbTest(pg, { accountId, campaignId: camp.id, config: { ...ab, winner } }).catch(() => undefined);
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, 'campaign.ab_winner_applied', $5, $6::jsonb)`,
      [
        accountId, workspaceId, camp.id, req.auth!.userId,
        `Applied A/B winner variant ${winner} to future leads for ${camp.name}`.slice(0, 500),
        JSON.stringify({ winner, variants, minSample: AB_MIN_SAMPLE }),
      ],
    ).catch(() => undefined);
    res.json({ campaign: updated.rows[0] ?? { ...camp, ab_winner: winner }, winner, variants });
  } catch (err) {
    logger.error({ err }, 'Failed to apply A/B winner');
    res.status(500).json({ error: 'Failed to apply A/B winner' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.patch('/campaigns/:id', growthManagerOnly, validate(campaignScheduleSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const body = req.body as z.infer<typeof campaignScheduleSchema>;
  try {
    const campRes = await pg.query<Record<string, unknown> & { id: string; name: string }>(
      `SELECT * FROM outreach_campaigns
       WHERE id = $1 AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    const camp = campRes.rows[0];
    if (!camp) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    const current = normalizeCampaignSchedule(camp);
    if (body.timezone !== undefined && !isValidTimezone(body.timezone)) {
      res.status(422).json({ error: 'Choose a valid IANA timezone (e.g. Africa/Lagos, Europe/London, UTC).', code: 'OUTREACH_INVALID_TIMEZONE' });
      return;
    }
    const nextStart = body.sendWindowStart !== undefined ? normalizeTimeHHMM(body.sendWindowStart, '') : current.sendWindowStart;
    const nextEnd = body.sendWindowEnd !== undefined ? normalizeTimeHHMM(body.sendWindowEnd, '') : current.sendWindowEnd;
    const toMinutes = (t: string) => { const [h, m] = t.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
    if (!nextStart || !nextEnd || toMinutes(nextEnd) <= toMinutes(nextStart)) {
      res.status(422).json({ error: 'Send window must use HH:MM times and end after it starts.', code: 'OUTREACH_INVALID_WINDOW' });
      return;
    }
    const schedule = normalizeCampaignSchedule({
      timezone: body.timezone ?? current.timezone,
      sendWindowStart: nextStart,
      sendWindowEnd: nextEnd,
      sendDays: body.sendDays !== undefined ? normalizeSendDays(body.sendDays) : current.sendDays,
      followUpDelayDays: body.followUpDelayDays !== undefined ? normalizeFollowUpDelayDays(body.followUpDelayDays) : current.followUpDelayDays,
      autoFollowups: body.autoFollowups !== undefined ? body.autoFollowups : current.autoFollowups,
    });
    const currentAb = normalizeCampaignAb(camp);
    const abTouched = body.abTestEnabled !== undefined || body.abSubjectB !== undefined || body.abBodyB !== undefined || body.abFollowupSubjectB !== undefined || body.abFollowupBodyB !== undefined || body.abFollowup2SubjectB !== undefined || body.abFollowup2BodyB !== undefined || body.abSplitPercent !== undefined;
    const nextAb = {
      enabled: body.abTestEnabled !== undefined ? body.abTestEnabled : currentAb.enabled,
      subjectB: body.abSubjectB !== undefined
        ? (body.abSubjectB ? body.abSubjectB.trim().slice(0, 250) || null : null)
        : currentAb.subjectB,
      bodyB: body.abBodyB !== undefined
        ? (body.abBodyB ? body.abBodyB.trim().slice(0, 12000) || null : null)
        : currentAb.bodyB,
      followupSubjectB: body.abFollowupSubjectB !== undefined
        ? (body.abFollowupSubjectB ? body.abFollowupSubjectB.trim().slice(0, 250) || null : null)
        : currentAb.followupSubjectB,
      followupBodyB: body.abFollowupBodyB !== undefined
        ? (body.abFollowupBodyB ? body.abFollowupBodyB.trim().slice(0, 12000) || null : null)
        : currentAb.followupBodyB,
      followup2SubjectB: body.abFollowup2SubjectB !== undefined
        ? (body.abFollowup2SubjectB ? body.abFollowup2SubjectB.trim().slice(0, 250) || null : null)
        : currentAb.followup2SubjectB,
      followup2BodyB: body.abFollowup2BodyB !== undefined
        ? (body.abFollowup2BodyB ? body.abFollowup2BodyB.trim().slice(0, 12000) || null : null)
        : currentAb.followup2BodyB,
      splitPercent: body.abSplitPercent !== undefined ? normalizeAbSplit(body.abSplitPercent) : currentAb.splitPercent,
      winner: abTouched ? null : currentAb.winner,
      autoWinner: body.abAutoWinner !== undefined ? body.abAutoWinner : currentAb.autoWinner,
    };
    if (!nextAb.enabled) nextAb.winner = null;
    if (nextAb.enabled && !nextAb.subjectB) {
      res.status(422).json({ error: 'Add the alternate Email 1 subject (variant B) before enabling A/B testing.', code: 'OUTREACH_AB_SUBJECT_REQUIRED' });
      return;
    }
    const updated = await pg.query<Record<string, unknown>>(
      `UPDATE outreach_campaigns SET
         timezone = $2, send_window_start = $3, send_window_end = $4,
         send_days = $5::int[], follow_up_delay_days = $6, auto_followups = $7,
         ab_test_enabled = $8, ab_subject_b = $9, ab_split_percent = $10,
         ab_body_b = $11, ab_winner = $12,
         ab_followup_subject_b = $13, ab_followup_body_b = $14, ab_auto_winner = $15,
         ab_followup2_subject_b = $16, ab_followup2_body_b = $17,
         updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [camp.id, schedule.timezone, schedule.sendWindowStart, schedule.sendWindowEnd, schedule.sendDays, schedule.followUpDelayDays, schedule.autoFollowups, nextAb.enabled, nextAb.subjectB, nextAb.splitPercent, nextAb.bodyB, nextAb.winner, nextAb.followupSubjectB, nextAb.followupBodyB, nextAb.autoWinner, nextAb.followup2SubjectB, nextAb.followup2BodyB],
    );
    const abSync = await syncCampaignAbTest(pg, { accountId, campaignId: camp.id, config: nextAb }).catch(() => ({ assigned: 0, draftsUpdated: 0 }));
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, 'campaign.schedule_updated', $5, $6::jsonb)`,
      [
        accountId, workspaceId, camp.id, req.auth!.userId,
        `Updated schedule for ${camp.name}: ${schedule.sendDays.join(',')} ${schedule.sendWindowStart}-${schedule.sendWindowEnd} ${schedule.timezone}, follow-up delay ${schedule.followUpDelayDays}d, auto follow-ups ${schedule.autoFollowups ? 'on' : 'off'}`.slice(0, 500),
        JSON.stringify({ schedule, ab: nextAb, abSync }),
      ],
    ).catch(() => undefined);
    res.json({ campaign: updated.rows[0] ?? { ...camp, ...schedule, ab_test_enabled: nextAb.enabled, ab_subject_b: nextAb.subjectB, ab_split_percent: nextAb.splitPercent } });
  } catch (err) {
    logger.error({ err }, 'Failed to update campaign schedule');
    res.status(500).json({ error: 'Failed to update campaign schedule' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/calendar', async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const parseDate = (raw: unknown): Date | null => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const from = parseDate(req.query.from) ?? new Date(Date.now() - 86_400_000);
  const to = parseDate(req.query.to) ?? new Date(Date.now() + 30 * 86_400_000);
  if (to.getTime() <= from.getTime() || to.getTime() - from.getTime() > 180 * 86_400_000) {
    res.status(422).json({ error: 'Choose a date range up to 180 days.' });
    return;
  }
  try {
    const { rows } = await pg.query<Record<string, unknown>>(
      `SELECT d.id, d.step, d.subject, d.status, d.scheduled_at, d.scheduled_by, d.schedule_error,
              l.id AS lead_id, l.company_name, l.contact_name, l.contact_email,
              l.status AS lead_status, l.is_hot, l.campaign_id,
              c.name AS campaign_name, c.timezone AS campaign_timezone, c.channel_id,
              ch.name AS channel_name
       FROM outreach_drafts d
       JOIN outreach_leads l ON l.id = d.lead_id
       JOIN outreach_campaigns c ON c.id = l.campaign_id
       LEFT JOIN channels ch ON ch.id = c.channel_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND d.status = 'approved' AND d.scheduled_at IS NOT NULL
         AND d.scheduled_at >= $3::timestamptz AND d.scheduled_at <= $4::timestamptz
       ORDER BY d.scheduled_at ASC
       LIMIT 500`,
      [accountId, workspaceId, from, to],
    );
    res.json({ scheduled: rows, from: from.toISOString(), to: to.toISOString() });
  } catch (err) {
    logger.error({ err }, 'Failed to load outreach calendar');
    res.status(500).json({ error: 'Failed to load Growth calendar' });
  }
});

const draftScheduleSchema = z.object({
  scheduledAt: z.string().max(64).nullable(),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/drafts/:id/schedule', growthManagerOnly, validate(draftScheduleSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  const { scheduledAt } = req.body as z.infer<typeof draftScheduleSchema>;
  try {
    const draftRes = await pg.query<Record<string, unknown> & {
      id: string; lead_id: string; step: number; status: string; lead_status: string;
      company_name: string; campaign_id: string;
    }>(
      `SELECT d.*, l.account_id, l.workspace_id, l.status AS lead_status,
              l.company_name, l.campaign_id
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
      res.status(409).json({ error: 'This draft is already sent/skipped and cannot be scheduled.', code: 'OUTREACH_DRAFT_CLOSED' });
      return;
    }
    if (['replied', 'unsubscribed', 'rejected', 'bounced'].includes(draft.lead_status)) {
      res.status(409).json({ error: 'This lead is closed — drafts can no longer be scheduled.', code: 'OUTREACH_LEAD_CLOSED' });
      return;
    }
    if (draft.status !== 'approved') {
      res.status(409).json({ error: 'Approve the lead/draft before scheduling it.', code: 'OUTREACH_NOT_APPROVED' });
      return;
    }
    const stepLabel = Number(draft.step) === 1 ? 'Email 1' : `Follow-up ${Number(draft.step) - 1}`;
    if (scheduledAt === null || scheduledAt === '') {
      const updated = await pg.query<Record<string, unknown>>(
        `UPDATE outreach_drafts SET
           scheduled_at = NULL, scheduled_by = NULL, schedule_error = NULL,
           schedule_attempts = 0, schedule_lock_until = NULL, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [draft.id],
      );
      await pg.query(
        `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
         VALUES ($1, $2, $3, $4, $5, 'draft.unscheduled', $6, $7::jsonb)`,
        [
          accountId, workspaceId, draft.campaign_id, draft.lead_id, req.auth!.userId,
          `Removed schedule for ${stepLabel} · ${draft.company_name}`.slice(0, 500),
          JSON.stringify({ draftId: draft.id, step: draft.step }),
        ],
      ).catch(() => undefined);
      res.json({ draft: updated.rows[0] });
      return;
    }
    const when = new Date(scheduledAt);
    if (Number.isNaN(when.getTime())) {
      res.status(422).json({ error: 'Enter a valid schedule date/time.', code: 'OUTREACH_INVALID_SCHEDULE' });
      return;
    }
    if (when.getTime() <= Date.now()) {
      res.status(422).json({ error: 'Schedule time must be in the future. Use Send now to send immediately.', code: 'OUTREACH_SCHEDULE_PAST' });
      return;
    }
    const updated = await pg.query<Record<string, unknown>>(
      `UPDATE outreach_drafts SET
         scheduled_at = $2, scheduled_by = $3, schedule_error = NULL,
         schedule_attempts = 0, schedule_lock_until = NULL, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [draft.id, when, req.auth!.userId],
    );
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, $5, 'draft.scheduled', $6, $7::jsonb)`,
      [
        accountId, workspaceId, draft.campaign_id, draft.lead_id, req.auth!.userId,
        `Scheduled ${stepLabel} for ${draft.company_name} · ${when.toISOString()}`.slice(0, 500),
        JSON.stringify({ draftId: draft.id, step: draft.step, scheduledAt: when.toISOString(), auto: false }),
      ],
    ).catch(() => undefined);
    res.json({ draft: updated.rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to schedule outreach draft');
    res.status(500).json({ error: 'Failed to schedule the draft' });
  }
});

// ── Phase 3B: booking link, meetings, prep, reminders & reassignment ──
const bookingLinkSchema = z.object({
  timezone: z.string().max(64).optional(),
  availDays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  windowStart: z.string().max(5).optional(),
  windowEnd: z.string().max(5).optional(),
  slotMinutes: z.number().int().min(10).max(240).optional(),
  active: z.boolean().optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'No booking link fields to update' });

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/booking-link', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const workspaceId = req.auth!.workspaceId ?? null;
    const requested = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    let targetUserId = req.auth!.userId;
    if (requested && requested !== req.auth!.userId) {
      if (!/^[0-9a-f-]{36}$/i.test(requested)) {
        res.status(422).json({ error: 'Invalid team member id.' });
        return;
      }
      if (!canManageOtherCalendars(req)) {
        res.status(403).json({ error: 'Supervisor access required to view another agent’s booking link.', code: 'CALENDAR_BLOCK_FORBIDDEN' });
        return;
      }
      if (!(await isActiveWorkspaceUser(pgOf(req), req.auth!.accountId, workspaceId, requested))) {
        res.status(422).json({ error: 'Choose an active team member.' });
        return;
      }
      targetUserId = requested;
    }
    const link = await ensureBookingLink(pgOf(req), {
      accountId: req.auth!.accountId, workspaceId, userId: targetUserId,
    });
    res.json({ bookingLink: link, urlPath: `/book/${link.token}` });
  } catch (err) {
    logger.error({ err }, 'Failed to load booking link');
    res.status(500).json({ error: 'Failed to load booking link' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.put('/booking-link', validate(bookingLinkSchema.extend({ userId: z.string().uuid().optional() })), async (req: AuthenticatedRequest, res: Response) => {
  const body = req.body as z.infer<typeof bookingLinkSchema> & { userId?: string };
  if (body.timezone !== undefined && !isValidTimezone(body.timezone)) {
    res.status(422).json({ error: 'Choose a valid IANA timezone (e.g. Africa/Lagos, Europe/London, UTC).', code: 'BOOKING_INVALID_TIMEZONE' });
    return;
  }
  const start = body.windowStart !== undefined ? normalizeTimeHHMM(body.windowStart, '') : undefined;
  const end = body.windowEnd !== undefined ? normalizeTimeHHMM(body.windowEnd, '') : undefined;
  const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  if ((body.windowStart !== undefined && !start) || (body.windowEnd !== undefined && !end)
    || (start && end && toMin(end) <= toMin(start))) {
    res.status(422).json({ error: 'Availability window must use HH:MM times and end after it starts.', code: 'BOOKING_INVALID_WINDOW' });
    return;
  }
  try {
    const workspaceId = req.auth!.workspaceId ?? null;
    let targetUserId = req.auth!.userId;
    if (body.userId && body.userId !== req.auth!.userId) {
      if (!canManageOtherCalendars(req)) {
        res.status(403).json({ error: 'Supervisor access required to edit another agent’s availability.', code: 'CALENDAR_BLOCK_FORBIDDEN' });
        return;
      }
      if (!(await isActiveWorkspaceUser(pgOf(req), req.auth!.accountId, workspaceId, body.userId))) {
        res.status(422).json({ error: 'Choose an active team member.' });
        return;
      }
      targetUserId = body.userId;
    }
    const current = await ensureBookingLink(pgOf(req), {
      accountId: req.auth!.accountId, workspaceId, userId: targetUserId,
    });
    const next = normalizeBookingAvailability({
      ...current,
      ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
      ...(body.availDays !== undefined ? { avail_days: body.availDays } : {}),
      ...(body.windowStart !== undefined ? { window_start: start } : {}),
      ...(body.windowEnd !== undefined ? { window_end: end } : {}),
      ...(body.slotMinutes !== undefined ? { slot_minutes: body.slotMinutes } : {}),
      ...(body.active !== undefined ? { active: body.active } : {}),
    });
    const link = await updateBookingLink(pgOf(req), {
      accountId: req.auth!.accountId, workspaceId, userId: targetUserId,
      input: {
        timezone: next.timezone, avail_days: next.availDays,
        window_start: next.windowStart, window_end: next.windowEnd,
        slot_minutes: next.slotMinutes, ...(body.active !== undefined ? { active: body.active } : {}),
      },
    });
    res.json({ bookingLink: link, urlPath: `/book/${link.token}` });
  } catch (err) {
    logger.error({ err }, 'Failed to save booking link');
    res.status(500).json({ error: 'Failed to save booking link' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/booking-availability', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = pgOf(req);
    const workspaceId = req.auth!.workspaceId ?? null;
    const requested = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    let targetUserId = req.auth!.userId;
    if (requested && requested !== req.auth!.userId) {
      if (!/^[0-9a-f-]{36}$/i.test(requested)) {
        res.status(422).json({ error: 'Invalid team member id.' });
        return;
      }
      if (!canManageOtherCalendars(req)) {
        res.status(403).json({ error: 'Supervisor access required to view another agent’s calendar.', code: 'CALENDAR_BLOCK_FORBIDDEN' });
        return;
      }
      if (!(await isActiveWorkspaceUser(pg, req.auth!.accountId, workspaceId, requested))) {
        res.status(422).json({ error: 'Choose an active team member.' });
        return;
      }
      targetUserId = requested;
    }
    const uuidParam = (raw: unknown): string | null => {
      if (typeof raw !== 'string' || !raw.trim()) return null;
      const value = raw.trim();
      if (!/^[0-9a-f-]{36}$/i.test(value)) return null;
      return value;
    };
    const availability = await getAgentBookingAvailability(pg, {
      accountId: req.auth!.accountId, workspaceId, userId: targetUserId,
      leadId: uuidParam(req.query.leadId),
      contactId: uuidParam(req.query.contactId),
      conversationId: uuidParam(req.query.conversationId),
    });
    res.json({ availability });
  } catch (err) {
    logger.error({ err }, 'Failed to load agent booking availability');
    res.status(500).json({ error: 'Could not load the agent calendar' });
  }
});

const manualMeetingSchema = z.object({
  title: z.string().max(255).optional(),
  scheduledAt: z.string().max(64),
  durationMinutes: z.number().int().min(5).max(240).optional(),
  timezone: z.string().max(64).optional(),
  location: z.string().max(500).optional(),
  notes: z.string().max(5000).optional(),
  assignedTo: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
  contactId: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(),
});
const meetingPatchSchema = z.object({
  title: z.string().max(255).optional(),
  scheduledAt: z.string().max(64).optional(),
  durationMinutes: z.number().int().min(5).max(240).optional(),
  location: z.string().max(500).optional(),
  notes: z.string().max(5000).optional(),
  status: z.enum(['scheduled', 'completed', 'cancelled', 'no_show']).optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'No meeting fields to update' });

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/meetings/upcoming', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const [accountId, workspaceId] = scopeParams(req);
    const windowMinutes = Number(req.query.window) || 30;
    const meetings = await listUpcomingMeetings(pgOf(req), {
      accountId, workspaceId, userId: req.auth!.userId, windowMinutes,
    });
    res.json({ meetings, generated_at: new Date().toISOString() });
  } catch (err) {
    logger.error({ err }, 'Failed to load upcoming meetings');
    res.status(500).json({ error: 'Failed to load upcoming meetings' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/meetings', async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  const parse = (raw: unknown): Date | null => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const from = parse(req.query.from);
  const to = parse(req.query.to);
  if ((from && to) && (to.getTime() <= from.getTime() || to.getTime() - from.getTime() > 366 * 86_400_000)) {
    res.status(422).json({ error: 'Choose a meeting date range up to 366 days.' });
    return;
  }
  const assignedRaw = typeof req.query.assigned_to === 'string' ? req.query.assigned_to.trim() : '';
  const assignedTo = assignedRaw === 'me' ? req.auth!.userId : (/^[0-9a-f-]{36}$/i.test(assignedRaw) ? assignedRaw : null);
  try {
    const meetings = await listMeetings(pgOf(req), { accountId, workspaceId, from, to, assignedTo });
    res.json({ meetings, from: from?.toISOString() ?? null, to: to?.toISOString() ?? null });
  } catch (err) {
    logger.error({ err }, 'Failed to list meetings');
    res.status(500).json({ error: 'Failed to load meetings' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/meetings/:id', async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }
  try {
    const detail = await getMeetingDetail(pgOf(req), { accountId, workspaceId, id: req.params.id });
    if (!detail) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }
    res.json(detail);
  } catch (err) {
    logger.error({ err }, 'Failed to load meeting detail');
    res.status(500).json({ error: 'Failed to load meeting' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/meetings', validate(manualMeetingSchema), async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const meeting = await createManualMeeting(pgOf(req), {
      accountId, workspaceId, userId: req.auth!.userId,
      input: req.body as z.infer<typeof manualMeetingSchema>,
    });
    res.status(201).json({ meeting });
  } catch (err) {
    if (err instanceof MeetingError) {
      res.status(err.status).json({ error: err.message, code: err.code, ...(err.details ?? {}) });
      return;
    }
    logger.error({ err }, 'Failed to create meeting');
    res.status(500).json({ error: 'Failed to create meeting' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.patch('/meetings/:id', validate(meetingPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  try {
    const meeting = await updateMeeting(pgOf(req), {
      accountId, workspaceId, userId: req.auth!.userId, id: req.params.id,
      input: req.body as z.infer<typeof meetingPatchSchema>,
    });
    res.json({ meeting });
  } catch (err) {
    if (err instanceof MeetingError) {
      res.status(err.status).json({ error: err.message, code: err.code, ...(err.details ?? {}) });
      return;
    }
    logger.error({ err }, 'Failed to update meeting');
    res.status(500).json({ error: 'Failed to update meeting' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/meetings/:id/reassign', growthSupervisorOnly, validate(z.object({
  assignedTo: z.string().uuid(),
  reason: z.string().max(500).nullable().optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  const { assignedTo, reason = null } = req.body as { assignedTo: string; reason?: string | null };
  try {
    const result = await reassignMeeting(pgOf(req), {
      accountId, workspaceId, actorUserId: req.auth!.userId, id: req.params.id, assignedTo, reason,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof MeetingError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, 'Failed to reassign meeting');
    res.status(500).json({ error: 'Failed to reassign meeting' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/leads/:id/reassign', growthSupervisorOnly, validate(z.object({
  ownerId: z.string().uuid(),
  reassignMeetings: z.boolean().optional(),
  reason: z.string().max(500).nullable().optional(),
})), async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  const { ownerId, reassignMeetings = true, reason = null } = req.body as {
    ownerId: string; reassignMeetings?: boolean; reason?: string | null;
  };
  try {
    const result = await reassignLeadOwner(pgOf(req), {
      accountId, workspaceId, actorUserId: req.auth!.userId, leadId: req.params.id,
      ownerId, reassignMeetings, reason,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof MeetingError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, 'Failed to reassign lead');
    res.status(500).json({ error: 'Failed to reassign lead' });
  }
});


// ── Phase 3C: calendar blocks / leave / OOO auto-reply settings ──────
const calendarBlockSchema = z.object({
  userId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).max(255),
  kind: z.enum(['leave', 'holiday', 'blocked', 'training']).optional(),
  startAt: z.string().min(1).max(64),
  endAt: z.string().min(1).max(64),
  timezone: z.string().max(64).optional(),
  notes: z.string().max(2000).nullable().optional(),
  autoReplyEnabled: z.boolean().optional(),
  autoReplyMessage: z.string().max(3000).nullable().optional(),
  backupUserId: z.string().uuid().nullable().optional(),
});
const calendarBlockPatchSchema = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  kind: z.enum(['leave', 'holiday', 'blocked', 'training']).optional(),
  startAt: z.string().min(1).max(64).optional(),
  endAt: z.string().min(1).max(64).optional(),
  timezone: z.string().max(64).optional(),
  notes: z.string().max(2000).nullable().optional(),
  autoReplyEnabled: z.boolean().optional(),
  autoReplyMessage: z.string().max(3000).nullable().optional(),
  backupUserId: z.string().uuid().nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'No block fields to update' });

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.get('/calendar-blocks', async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  const parse = (raw: unknown): Date | null => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const from = parse(req.query.from);
  const to = parse(req.query.to);
  try {
    const blocks = await listCalendarBlocks(pgOf(req), { accountId, workspaceId, from, to });
    res.json({ blocks, from: from?.toISOString() ?? null, to: to?.toISOString() ?? null });
  } catch (err) {
    logger.error({ err }, 'Failed to list calendar blocks');
    res.status(500).json({ error: 'Failed to load calendar blocks' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.post('/calendar-blocks', validate(calendarBlockSchema), async (req: AuthenticatedRequest, res: Response) => {
  const [accountId, workspaceId] = scopeParams(req);
  const body = req.body as z.infer<typeof calendarBlockSchema>;
  const actorId = req.auth!.userId;
  const targetUserId = body.userId === undefined ? actorId : body.userId;
  const isSelfOnly = targetUserId !== null && targetUserId === actorId;
  if (!isSelfOnly && !canManageOtherCalendars(req)) {
    res.status(403).json({
      error: 'Admin/supervisor access required to block the whole workspace or another agent’s calendar.',
      code: 'CALENDAR_BLOCK_FORBIDDEN',
    });
    return;
  }
  try {
    const block = await createCalendarBlock(pgOf(req), {
      accountId, workspaceId, actorUserId: actorId,
      input: { ...body, userId: targetUserId },
    });
    res.status(201).json({ block });
  } catch (err) {
    if (err instanceof CalendarBlockError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, 'Failed to create calendar block');
    res.status(500).json({ error: 'Failed to create calendar block' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.patch('/calendar-blocks/:id', validate(calendarBlockPatchSchema), async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) {
    res.status(404).json({ error: 'Calendar block not found' });
    return;
  }
  try {
    const existing = await pg.query<{ user_id: string | null }>(
      `SELECT user_id FROM outreach_calendar_blocks
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    if (!existing.rows[0]) {
      res.status(404).json({ error: 'Calendar block not found' });
      return;
    }
    const ownerId = existing.rows[0].user_id;
    if (ownerId !== req.auth!.userId && !canManageOtherCalendars(req)) {
      res.status(403).json({ error: 'Admin/supervisor access required to edit this calendar block.', code: 'CALENDAR_BLOCK_FORBIDDEN' });
      return;
    }
    const block = await updateCalendarBlock(pg, {
      accountId, workspaceId, actorUserId: req.auth!.userId, id: req.params.id,
      input: req.body as z.infer<typeof calendarBlockPatchSchema>,
    });
    res.json({ block });
  } catch (err) {
    if (err instanceof CalendarBlockError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, 'Failed to update calendar block');
    res.status(500).json({ error: 'Failed to update calendar block' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outreachRouter.delete('/calendar-blocks/:id', async (req: AuthenticatedRequest, res: Response) => {
  const pg = pgOf(req);
  const [accountId, workspaceId] = scopeParams(req);
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) {
    res.status(404).json({ error: 'Calendar block not found' });
    return;
  }
  try {
    const existing = await pg.query<{ user_id: string | null }>(
      `SELECT user_id FROM outreach_calendar_blocks
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [req.params.id, accountId, workspaceId],
    );
    if (!existing.rows[0]) {
      res.status(404).json({ error: 'Calendar block not found' });
      return;
    }
    const ownerId = existing.rows[0].user_id;
    if (ownerId !== req.auth!.userId && !canManageOtherCalendars(req)) {
      res.status(403).json({ error: 'Admin/supervisor access required to remove this calendar block.', code: 'CALENDAR_BLOCK_FORBIDDEN' });
      return;
    }
    const deleted = await deleteCalendarBlock(pg, {
      accountId, workspaceId, actorUserId: req.auth!.userId, id: req.params.id,
    });
    if (!deleted) {
      res.status(404).json({ error: 'Calendar block not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete calendar block');
    res.status(500).json({ error: 'Failed to delete calendar block' });
  }
});
